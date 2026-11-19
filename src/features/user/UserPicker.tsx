import * as Haptics from 'expo-haptics';
import { Building2, ChevronLeft, Layers, Search, Users, X } from 'lucide-react-native';
import { type ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View, type GestureResponderEvent } from 'react-native';
import Animated, { SlideInLeft, SlideInRight } from 'react-native-reanimated';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { LineInput } from '../../ui/LineInput';
import { type Colors, inputTypography, pressed, radius, sourceColors, spacing, typography } from '../../ui/tokens';
import type { Candidate } from '../dialog/info/api';
import { EntryPanel, HEADER_HEIGHT, isGroup, MemberBar, pickKey, PickRow, PickerFooter, type Picked, type PickedUser, ROW_HEIGHT, SectionHeader, SelectedSheet, SourceRow } from './pickerParts';
import { pickerApi, type PickGroup, type PickSources, type PickUser } from './pickerApi';

export const USER_PICKER_TEXTS = [
  '选择成员', '搜索成员、部门或项目', '搜索成员、群组、部门或项目', '全部成员', '按部门', '按项目', '部门', '项目', '最近联系', '最近会话', '成员', '群组', '部门和项目', '搜索',
  '(*) 人', '已选(*)', '全选(*)人', '已全选', '已选', '最多可选(*)人', '最多可选(*)项', '确定', '取消', '清空', '暂无', '加载失败', '没有找到「(*)」', '已超过最大选择数量',
] as const;

const SEARCH_DELAY = 300;
const PAGE_SLIDE = 250;

type MemberKey = 'all' | `dept:${number}` | `proj:${number}`;
type PageKey = 'home' | 'depts' | 'projs' | MemberKey;

interface MemberState {
  list: PickUser[];
  page: number;
  last: number;
  total: number | null;
  loading: boolean;
}

const EMPTY_MEMBERS: MemberState = { list: [], page: 0, last: 1, total: null, loading: false };

type Row =
  | { type: 'header'; id: string; title: string }
  | { type: 'pick'; id: string; item: PickUser | PickGroup }
  | { type: 'source'; id: string; key: MemberKey; name: string; count: number; badge: number; level: number; project: boolean; color: string };

function isMemberKey(key: PageKey): key is MemberKey {
  return key === 'all' || key.startsWith('dept:') || key.startsWith('proj:');
}

function plain({ userid, nickname, userimg, bot, ai }: PickedUser): PickedUser {
  return { userid, nickname, userimg, bot, ai };
}

/**
 * 人员选择（与网页手机端 UserSelect 同一套设计）：首页为入口（全部成员、按部门、按项目）与最近联系，逐级点进成员列表，任何一级都能搜
 * 选择在选人页里进行，点「确定」交回 onConfirm（返回 Promise 时等它完成才关，失败留在页里）；关闭后调用 onClose
 * 自己总在选中里（锁定显示，不计数、不交回）；disabled 里的人不可选，值为原因；max 为 1 时单选
 * dialogs（转发、发送任务）为选会话：首页为最近会话，群也能选、能搜，自己可选，不提供全选
 */
export function UserPicker({ title, initial, max, disabled, humans = false, dialogs = false, colors, onConfirm, onClose }: {
  title?: string;
  initial: Candidate[];
  max?: number;
  disabled?: Record<number, string>;
  /** 不列机器人 */
  humans?: boolean;
  dialogs?: boolean;
  colors: Colors;
  onConfirm: (users: PickedUser[], groups: PickGroup[]) => Promise<unknown> | void;
  onClose: () => void;
}) {
  const single = max === 1;
  const [selected, setSelected] = useState<Picked[]>(initial);
  // move：怎么到的当前页，刚打开不动，往里走从右滑入，返回从左滑入
  const [pages, setPages] = useState<{ stack: PageKey[]; move: 'open' | 'forward' | 'back' }>({ stack: ['home'], move: 'open' });
  const [key, setKey] = useState('');
  const [recents, setRecents] = useState<(PickUser | PickGroup)[] | null>(null);
  const [sources, setSources] = useState<PickSources | 'failed' | null>(null);
  const [members, setMembers] = useState<Record<string, MemberState>>({});
  const [results, setResults] = useState<Record<string, PickUser[] | 'failed'>>({});
  const [pillLoading, setPillLoading] = useState(false);
  const [showSelected, setShowSelected] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const membersRef = useRef(members);
  const selectedRef = useRef(selected);
  const listRef = useRef<FlatList<Row>>(null);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const page = pages.stack[pages.stack.length - 1];
  const word = key.trim();

  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  useEffect(() => {
    pickerApi.recents(humans, dialogs).then(setRecents, () => setRecents([]));
    pickerApi.sources().then(setSources, () => setSources('failed'));
  }, [humans, dialogs]);

  const loaded = sources && sources !== 'failed' ? sources : null;
  const departmentOf = (id: number) => loaded?.departments.find((dept) => dept.id === id);
  const projectOf = (id: number) => loaded?.projects.find((project) => project.id === id);
  const selectedKeys = useMemo(() => new Set(selected.map(pickKey)), [selected]);
  // 选中的人（来源里的已选数、全选按人算）
  const selectedIds = useMemo(() => new Set(selected.flatMap((item) => (isGroup(item) ? [] : [item.userid]))), [selected]);

  const updateMembers = (memberKey: MemberKey, state: MemberState) => {
    membersRef.current = { ...membersRef.current, [memberKey]: state };
    setMembers(membersRef.current);
  };

  // 成员列表的下一页（进入时取第一页，滚到底再取）
  const loadMembers = async (memberKey: MemberKey) => {
    const state = membersRef.current[memberKey] ?? EMPTY_MEMBERS;
    if (state.loading || state.page >= state.last) return;
    updateMembers(memberKey, { ...state, loading: true });
    const id = Number(memberKey.slice(5));
    const params = memberKey.startsWith('dept:') ? { departments: departmentOf(id)?.ids ?? [id] } : memberKey.startsWith('proj:') ? { projectId: id } : {};
    try {
      const data = await pickerApi.members({ ...params, page: state.page + 1 });
      const current = membersRef.current[memberKey];
      updateMembers(memberKey, { list: [...current.list, ...data.list], page: data.page, last: data.last, total: data.total, loading: false });
    } catch (error) {
      const current = membersRef.current[memberKey];
      updateMembers(memberKey, { ...current, last: current.page, loading: false });
      showToast({ message: (error instanceof Error && error.message) || t('加载失败'), type: 'error' });
    }
  };

  // 全选前取完剩下的页
  const loadAll = async (memberKey: MemberKey) => {
    for (;;) {
      const state = membersRef.current[memberKey] ?? EMPTY_MEMBERS;
      if (state.page >= state.last) return;
      await loadMembers(memberKey);
      if ((membersRef.current[memberKey]?.page ?? 0) === state.page) return;
    }
  };

  const push = (next: PageKey) => {
    setKey('');
    setPages(({ stack }) => ({ stack: [...stack, next], move: 'forward' }));
    if (isMemberKey(next)) loadMembers(next);
  };
  const pop = () => setPages(({ stack }) => ({ stack: stack.slice(0, -1), move: 'back' }));

  // 搜索：同一个词只请求一次
  useEffect(() => {
    if (!word || results[word]) return;
    let stale = false;
    const timer = setTimeout(() => {
      pickerApi.search(word, humans).then((list) => {
        if (!stale) setResults((current) => ({ ...current, [word]: list }));
      }, () => !stale && setResults((current) => ({ ...current, [word]: 'failed' })));
    }, SEARCH_DELAY);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [word, humans, results]);

  const reasonOf = (item: Picked) => (isGroup(item) ? undefined : disabled?.[item.userid]);
  const locked = (item: PickUser | PickGroup) => !dialogs && !isGroup(item) && item.self && !reasonOf(item);

  const toggle = (item: PickUser | PickGroup) => {
    const reason = reasonOf(item);
    if (reason) {
      showToast({ message: reason });
      return;
    }
    if (locked(item)) return;
    const itemKey = pickKey(item);
    if (selectedKeys.has(itemKey)) {
      setSelected(selected.filter((one) => pickKey(one) !== itemKey));
    } else if (single) {
      setSelected([item]);
    } else if (max && selected.length >= max) {
      showToast({ message: t('已超过最大选择数量') });
      return;
    } else {
      setSelected([...selected, item]);
    }
    Haptics.selectionAsync().catch(() => {});
  };

  // 来源里已选的人数：项目按成员名单，部门、全部成员按已取回的人
  const selectedIn = (memberKey: MemberKey) => {
    if (memberKey.startsWith('proj:')) return (projectOf(Number(memberKey.slice(5)))?.userids ?? []).filter((id) => selectedIds.has(id)).length;
    return (members[memberKey]?.list ?? []).filter((user) => selectedIds.has(user.userid)).length;
  };

  const titleOf = (pageKey: PageKey) => {
    if (pageKey === 'home') return title ?? t('选择成员');
    if (pageKey === 'depts') return t('部门');
    if (pageKey === 'projs') return t('项目');
    if (pageKey === 'all') return t('全部成员');
    const id = Number(pageKey.slice(5));
    return (pageKey.startsWith('dept:') ? departmentOf(id)?.name : projectOf(id)?.name) ?? '';
  };

  const departmentRows = (match?: string): Row[] => (loaded?.departments ?? [])
    .map((dept, index) => ({ dept, color: dept.id === 0 ? sourceColors.noDepartment : sourceColors.departments[index % sourceColors.departments.length] }))
    .filter(({ dept }) => !match || dept.name.toLowerCase().includes(match))
    .map(({ dept, color }) => {
      const memberKey = `dept:${dept.id}` as const;
      return { type: 'source', id: memberKey, key: memberKey, name: dept.name, count: dept.count, badge: selectedIn(memberKey), level: match ? 0 : dept.level, project: false, color };
    });
  const projectRows = (match?: string): Row[] => (loaded?.projects ?? [])
    .filter((project) => !match || project.name.toLowerCase().includes(match))
    .map((project) => {
      const memberKey = `proj:${project.id}` as const;
      return { type: 'source', id: memberKey, key: memberKey, name: project.name, count: project.userids.length, badge: selectedIn(memberKey), level: 0, project: true, color: sourceColors.project };
    });
  const pickRows = (list: (PickUser | PickGroup)[], prefix: string): Row[] => list.map((item) => ({ type: 'pick', id: `${prefix}${pickKey(item)}`, item }));

  // 当前页的行；sticky 为吸顶的分节标题，letters 为字母索引
  const view = (() => {
    const rows: Row[] = [];
    let loading = false;
    let empty = '';
    let letters = false;
    if (word) {
      const found = results[word];
      const lower = word.toLowerCase();
      const sourcesFound = [...departmentRows(lower), ...projectRows(lower)];
      const groupsFound = dialogs ? (recents ?? []).filter((item) => isGroup(item) && item.match.includes(lower)) : [];
      if (Array.isArray(found) && found.length > 0) rows.push({ type: 'header', id: 'h-users', title: t('成员') }, ...pickRows(found, 's-'));
      if (groupsFound.length > 0) rows.push({ type: 'header', id: 'h-groups', title: t('群组') }, ...pickRows(groupsFound, 's-'));
      if (sourcesFound.length > 0) rows.push({ type: 'header', id: 'h-sources', title: t('部门和项目') }, ...sourcesFound);
      loading = found === undefined;
      if (!loading && rows.length === 0) empty = found === 'failed' ? t('加载失败') : t('没有找到「(*)」', word);
    } else if (page === 'home') {
      // 没有最近记录时整块不显示，只留入口
      if (recents?.length) rows.push({ type: 'header', id: 'h-recent', title: dialogs ? t('最近会话') : t('最近联系') }, ...pickRows(recents, 'r-'));
      loading = recents === null;
    } else if (page === 'depts' || page === 'projs') {
      rows.push(...(page === 'depts' ? departmentRows() : projectRows()));
      loading = sources === null;
      if (!loading && rows.length === 0) empty = sources === 'failed' ? t('加载失败') : t('暂无');
    } else {
      const state = members[page] ?? EMPTY_MEMBERS;
      loading = state.loading;
      if (page === 'all') {
        // 按拼音首字母分组，非字母开头的归到最后的「#」（同通讯录习惯）
        const others: PickUser[] = [];
        let letter = '';
        state.list.forEach((user) => {
          if (!/^[A-Z]$/.test(user.az)) {
            others.push(user);
            return;
          }
          if (user.az !== letter) {
            letter = user.az;
            rows.push({ type: 'header', id: `az-${letter}`, title: letter });
          }
          rows.push({ type: 'pick', id: `u-${user.userid}`, item: user });
        });
        if (others.length > 0) rows.push({ type: 'header', id: 'az-#', title: '#' }, ...pickRows(others, 'u-'));
        letters = true;
      } else {
        rows.push(...pickRows(state.list, 'u-'));
      }
      if (!loading && state.page > 0 && rows.length === 0) empty = t('暂无');
    }
    const sticky = word || page === 'all' ? rows.flatMap((row, index) => (row.type === 'header' ? [index] : [])) : [];
    return { rows, loading, empty, letters, sticky };
  })();

  // 每行的位置（行高固定），给滚动到字母用
  let top = 0;
  const offsets = view.rows.map((row) => {
    const at = top;
    top += row.type === 'header' ? HEADER_HEIGHT : ROW_HEIGHT;
    return at;
  });

  // 成员页顶部：人数、已选数与全选
  const memberBar = (() => {
    if (word || !isMemberKey(page)) return null;
    const state = members[page] ?? EMPTY_MEMBERS;
    const id = Number(page.slice(5));
    const total = state.total ?? (page === 'all' ? loaded?.total : page.startsWith('dept:') ? departmentOf(id)?.count : projectOf(id)?.userids.length) ?? 0;
    const count = page === 'all' ? selectedIds.size : selectedIn(page);
    const pool = state.list.filter((user) => !disabled?.[user.userid]);
    const complete = state.page > 0 && state.page >= state.last;
    const pillCount = complete ? pool.length : total - (state.list.length - pool.length);
    const on = complete && pool.length > 0 && pool.every((user) => selectedIds.has(user.userid));
    const pill = single || dialogs || pillCount <= 0 ? null : {
      count: pillCount,
      on,
      loading: pillLoading,
      onPress: async () => {
        setPillLoading(true);
        await loadAll(page);
        setPillLoading(false);
        const list = (membersRef.current[page]?.list ?? []).filter((user) => !disabled?.[user.userid]);
        const current = selectedRef.current;
        const keys = new Set(current.map(pickKey));
        if (list.length > 0 && list.every((user) => keys.has(pickKey(user)))) {
          const remove = new Set(list.filter((user) => !locked(user)).map(pickKey));
          setSelected(current.filter((item) => !remove.has(pickKey(item))));
        } else {
          const add = list.filter((user) => !keys.has(pickKey(user)));
          const room = max ? Math.max(0, max - current.length) : add.length;
          if (add.length > room) showToast({ message: t('已超过最大选择数量') });
          setSelected([...current, ...add.slice(0, room)]);
        }
        Haptics.selectionAsync().catch(() => {});
      },
    };
    return { text: `${t('(*) 人', total)}${count > 0 ? ` · ${t('已选(*)', count)}` : ''}`, pill };
  })();

  const entries = (() => {
    const deptIds = new Set((loaded?.departments ?? []).flatMap((dept) => (members[`dept:${dept.id}`]?.list ?? []).map((user) => user.userid)));
    const projIds = new Set((loaded?.projects ?? []).flatMap((project) => project.userids));
    const count = (ids: Set<number>) => [...ids].filter((id) => selectedIds.has(id)).length;
    return [
      { key: 'all', name: t('全部成员'), icon: Users, color: sourceColors.all, count: loaded?.total, badge: 0 },
      { key: 'depts', name: t('按部门'), icon: Building2, color: sourceColors.departmentEntry, badge: count(deptIds) },
      { key: 'projs', name: t('按项目'), icon: Layers, color: sourceColors.project, badge: count(projIds) },
    ];
  })();

  const openSource = (memberKey: MemberKey) => {
    if (word) {
      // 从搜索结果进部门、项目：退出搜索，返回时经过它的列表
      setKey('');
      setPages({ stack: ['home', memberKey.startsWith('dept:') ? 'depts' : 'projs', memberKey], move: 'forward' });
      loadMembers(memberKey);
      return;
    }
    push(memberKey);
  };

  // 字母索引：点或拖到字母，列表滚到那一组
  const letterRows = view.letters && !word ? view.rows.flatMap((row, index) => (row.type === 'header' ? [{ title: row.title, index }] : [])) : [];
  const letterAt = useRef('');
  const onLetter = (event: GestureResponderEvent) => {
    const index = Math.floor(event.nativeEvent.locationY / LETTER_HEIGHT);
    const target = letterRows[Math.max(0, Math.min(letterRows.length - 1, index))];
    if (!target || target.title === letterAt.current) return;
    letterAt.current = target.title;
    listRef.current?.scrollToOffset({ offset: offsets[target.index], animated: false });
    Haptics.selectionAsync().catch(() => {});
  };

  const canSubmit = selected.length > 0 || initial.length > 0;
  const submit = (close: () => void) => {
    setSubmitting(true);
    const users = selected.filter((item): item is PickedUser => !isGroup(item)).map(plain);
    const groups = selected.filter(isGroup);
    Promise.resolve(onConfirm(users, groups)).then(close, () => setSubmitting(false));
  };

  const renderRow = ({ item }: { item: Row }) => {
    if (item.type === 'header') return <SectionHeader title={item.title} colors={colors} />;
    if (item.type === 'source') {
      return (
        <SourceRow
          name={item.name}
          count={item.count}
          badge={item.badge}
          icon={item.project ? Layers : Building2}
          color={item.color}
          level={item.level}
          word={word}
          colors={colors}
          onPress={() => openSource(item.key)}
        />
      );
    }
    const pick = item.item;
    return (
      <PickRow
        item={pick}
        word={word}
        on={selectedKeys.has(pickKey(pick))}
        single={single}
        locked={locked(pick)}
        reason={reasonOf(pick)}
        colors={colors}
        onPress={() => toggle(pick)}
      />
    );
  };

  const depth = pages.stack.length;
  return (
    <>
      <BottomSheet
        title={word ? t('搜索') : titleOf(page)}
        fill
        list
        onClose={onClose}
        // 返回键、下拉、点遮罩：先退出搜索、退回上一级
        beforeClose={() => {
          if (word) {
            setKey('');
            return Promise.reject();
          }
          if (depth > 1) {
            pop();
            return Promise.reject();
          }
          return Promise.resolve();
        }}
        // 搜索中返回的是当前页（退出搜索），否则是上一级
        left={({ close }) => (word || depth > 1
          ? (
            <Pressable onPress={word ? () => setKey('') : pop} hitSlop={10} style={({ pressed: down }) => [styles.back, down && { opacity: pressed.iconOpacity }]}>
              <Icon icon={ChevronLeft} color={colors.text2} size={22} />
              <Text style={[typography.callout, styles.backText, { color: colors.text2 }]} numberOfLines={1}>{titleOf(word ? page : pages.stack[depth - 2])}</Text>
            </Pressable>
          )
          : (
            <Pressable onPress={close} hitSlop={8} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
              <Text style={[typography.callout, { color: colors.text2 }]}>{t('取消')}</Text>
            </Pressable>
          ))}
        right={<View />}
      >
        {({ bottom, close }) => (
          <View style={styles.body}>
            <View style={[styles.search, { backgroundColor: colors.fill }]}>
              <Pressable onPress={() => inputRef.current?.focus()} hitSlop={8}>
                <Icon icon={Search} color={colors.text3} size={16} />
              </Pressable>
              <LineInput
                ref={inputRef}
                value={key}
                onChangeText={setKey}
                placeholder={dialogs ? t('搜索成员、群组、部门或项目') : t('搜索成员、部门或项目')}
                placeholderTextColor={colors.text4}
                returnKeyType="search"
                style={[inputTypography.body, styles.searchInput, { color: colors.text }]}
              />
              {!!key && (
                <Pressable
                  onPress={() => {
                    setKey('');
                    inputRef.current?.focus();
                  }}
                  hitSlop={10}
                  style={[styles.clear, { backgroundColor: colors.text4 }]}
                >
                  <Icon icon={X} color={colors.surface} size={12} />
                </Pressable>
              )}
            </View>
            <Animated.View
              key={word ? 'search' : `${depth}-${page}`}
              entering={word || pages.move === 'open' ? undefined : (pages.move === 'back' ? SlideInLeft : SlideInRight).duration(PAGE_SLIDE)}
              style={styles.page}
            >
              {memberBar && <MemberBar text={memberBar.text} pill={memberBar.pill} colors={colors} />}
              <FlatList
                ref={listRef}
                data={view.rows}
                keyExtractor={(row) => row.id}
                renderItem={renderRow}
                stickyHeaderIndices={view.sticky}
                getItemLayout={page === 'home' && !word ? undefined : (_, index) => ({
                  length: view.rows[index]?.type === 'header' ? HEADER_HEIGHT : ROW_HEIGHT,
                  offset: offsets[index] ?? 0,
                  index,
                })}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                // Android 默认裁剪屏外行，快速换页、数据变化时 Fabric 插入视图会越界崩溃
                removeClippedSubviews={false}
                onEndReached={() => !word && isMemberKey(page) && loadMembers(page)}
                onEndReachedThreshold={0.5}
                ListHeaderComponent={page === 'home' && !word ? <EntryPanel entries={entries} colors={colors} onPress={(entry) => push(entry as PageKey)} /> : undefined}
                ListFooterComponent={view.loading
                  ? <ActivityIndicator style={styles.placeholder} color={colors.text3} />
                  : view.empty ? (
                    <View style={styles.empty}>
                      <Icon icon={Search} color={colors.text3} size={28} />
                      <Text style={[typography.subhead, { color: colors.text3 }]}>{view.empty}</Text>
                    </View>
                  ) : undefined}
                style={styles.list}
                contentContainerStyle={letterRows.length > 0 && styles.withIndex}
              />
              {letterRows.length > 1 && (
                <View style={styles.index} pointerEvents="box-none">
                  <View
                    onStartShouldSetResponder={() => true}
                    onResponderGrant={onLetter}
                    onResponderMove={onLetter}
                    onResponderRelease={() => {
                      letterAt.current = '';
                    }}
                  >
                    <View pointerEvents="none">
                      {letterRows.map((letter) => (
                        <Text key={letter.title} style={[typography.caption2, styles.letter, { color: colors.primaryText }]} allowFontScaling={false}>{letter.title}</Text>
                      ))}
                    </View>
                  </View>
                </View>
              )}
            </Animated.View>
            <PickerFooter
              selected={selected}
              max={max}
              dialogs={dialogs}
              canSubmit={canSubmit}
              submitting={submitting}
              bottom={bottom}
              colors={colors}
              onOpen={() => setShowSelected(true)}
              onSubmit={() => submit(close)}
            />
          </View>
        )}
      </BottomSheet>
      {showSelected && (
        <SelectedSheet
          selected={selected}
          max={max}
          colors={colors}
          onRemove={(itemKey) => setSelected(selected.filter((item) => pickKey(item) !== itemKey))}
          onClear={() => setSelected([])}
          onClose={() => setShowSelected(false)}
        />
      )}
    </>
  );
}

const LETTER_HEIGHT = 16;

const styles = StyleSheet.create({
  body: { flex: 1 },
  back: { flexDirection: 'row', alignItems: 'center', marginLeft: -spacing.xs, maxWidth: '100%' },
  backText: { flexShrink: 1 },
  search: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 36, marginHorizontal: spacing.page, marginBottom: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.block },
  searchInput: { flex: 1, paddingVertical: 0 },
  clear: { width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  page: { flex: 1 },
  list: { flex: 1 },
  withIndex: { paddingRight: spacing.lg },
  placeholder: { marginVertical: spacing.xxl },
  empty: { alignItems: 'center', gap: spacing.sm, paddingTop: 70, paddingHorizontal: spacing.lg },
  index: { position: 'absolute', right: 2, top: 0, bottom: 0, width: 20, justifyContent: 'center', alignItems: 'center' },
  letter: { height: LETTER_HEIGHT, lineHeight: LETTER_HEIGHT, textAlign: 'center', width: 20 },
});
