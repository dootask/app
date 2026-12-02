import { Check, ChevronLeft, ChevronRight, FolderKanban } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, LinearTransition, useAnimatedStyle, withTiming } from 'react-native-reanimated';

import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { SearchField } from '../../ui/SearchField';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { taskAddApi, type AddPlace, type PickProject, type Place } from './api';

export const PLACE_PICKER_TEXTS = ['放到哪里', '搜索项目或列表', '最近', '全部项目', '仅 1 个列表', '暂无', '加载失败', '重试'] as const;

const MORPH = LinearTransition.duration(180);
const HEIGHT = { header: 36, recent: 60, project: 52, column: 46 } as const;

type Row =
  | { type: 'header'; key: string; label: string }
  | { type: 'recent'; key: string; project: PickProject; column: Place }
  | { type: 'project'; key: string; project: PickProject; open: boolean }
  | { type: 'column'; key: string; project: PickProject; column: Place };

/**
 * 选项目里的列表（新建任务放到哪里、移动 / 复制任务到哪里）：「最近」一次选完（最近新建任务用过的）；「全部项目」为手风琴，点项目原地展开它的列表，
 * 可同时展开多个，打开时展开当前项目；只有一个列表的项目点了直接选中。搜索同时匹配项目名与列表名，命中的都展开
 */
export function PlacePicker({ title, selected, colors, onPick, onClose, back }: {
  /** 默认「放到哪里」 */
  title?: string;
  selected: AddPlace;
  colors: Colors;
  onPick: (place: AddPlace) => void;
  onClose: () => void;
  /** 是上一步弹窗的下一级：左上角显示返回 */
  back?: boolean;
}) {
  const [data, setData] = useState<{ projects: PickProject[]; recent: { projectId: number; columnId: number }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [keyword, setKeyword] = useState('');
  const [expanded, setExpanded] = useState<number[]>([selected.projectId]);
  const scrolled = useRef(false);
  const listRef = useRef<Animated.FlatList<Row>>(null);

  const retry = useCallback(() => {
    setError(null);
    setAttempt((count) => count + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    taskAddApi.places().then(
      (res) => {
        if (alive) setData({ ...res, projects: res.projects.filter((item) => item.columns.length > 0) });
      },
      (err: unknown) => {
        if (alive) setError((err instanceof Error && err.message) || t('加载失败'));
      },
    );
    return () => {
      alive = false;
    };
  }, [attempt]);

  const word = keyword.trim().toLowerCase();
  const rows = useMemo(() => {
    if (!data) return [];
    const list: Row[] = [];
    if (word) {
      data.projects.forEach((project) => {
        const columns = project.name.toLowerCase().includes(word)
          ? project.columns
          : project.columns.filter((column) => column.name.toLowerCase().includes(word));
        if (columns.length === 0) return;
        list.push({ type: 'project', key: `p${project.id}`, project, open: true });
        columns.forEach((column) => list.push({ type: 'column', key: `c${column.id}`, project, column }));
      });
      return list;
    }
    const recent = data.recent.flatMap(({ projectId, columnId }) => {
      const project = data.projects.find((item) => item.id === projectId);
      const column = project?.columns.find((item) => item.id === columnId);
      return project && column ? [{ type: 'recent' as const, key: `r${column.id}`, project, column }] : [];
    });
    if (recent.length > 0) list.push({ type: 'header', key: 'h-recent', label: t('最近') }, ...recent);
    list.push({ type: 'header', key: 'h-all', label: t('全部项目') });
    data.projects.forEach((project) => {
      const open = expanded.includes(project.id) && project.columns.length > 1;
      list.push({ type: 'project', key: `p${project.id}`, project, open });
      if (open) project.columns.forEach((column) => list.push({ type: 'column', key: `c${column.id}`, project, column }));
    });
    return list;
  }, [data, word, expanded]);

  const offsets = useMemo(() => {
    let sum = 0;
    return rows.map((row) => {
      const offset = sum;
      sum += HEIGHT[row.type];
      return offset;
    });
  }, [rows]);

  return (
    <BottomSheet
      title={title ?? t('放到哪里')}
      fill
      list
      onClose={onClose}
      left={back && (({ close }) => (
        <Pressable onPress={close} hitSlop={10} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
          <Icon icon={ChevronLeft} color={colors.text2} size={24} />
        </Pressable>
      ))}
    >
      {({ close, bottom }) => {
        const pick = (project: PickProject, column: Place) => {
          onPick({ projectId: project.id, projectName: project.name, columnId: column.id, columnName: column.name });
          close();
        };
        const pressProject = (project: PickProject) => {
          if (project.columns.length === 1) {
            pick(project, project.columns[0]);
            return;
          }
          setExpanded((list) => (list.includes(project.id) ? list.filter((id) => id !== project.id) : [...list, project.id]));
        };
        return (
          <>
            <SearchField value={keyword} onChangeText={setKeyword} placeholder={t('搜索项目或列表')} colors={colors} style={styles.search} />
            {!data && (
              <View style={styles.loading}>
                {error !== null
                  ? (
                    <>
                      <Text style={[typography.subhead, styles.errorText, { color: colors.text3 }]}>{error}</Text>
                      <Pressable
                        onPress={retry}
                        hitSlop={8}
                        style={({ pressed: down }) => [styles.retry, { backgroundColor: colors.fill }, down && { opacity: pressed.iconOpacity }]}
                      >
                        <Text style={[typography.footnote, { color: colors.primaryText }]}>{t('重试')}</Text>
                      </Pressable>
                    </>
                  )
                  : <ActivityIndicator color={colors.text3} />}
              </View>
            )}
            {!!data && (
              <Animated.FlatList
                ref={listRef}
                data={rows}
                keyExtractor={(row) => row.key}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingBottom: bottom }}
                itemLayoutAnimation={MORPH}
                getItemLayout={(_, index) => ({ length: HEIGHT[rows[index].type], offset: offsets[index], index })}
                onLayout={(event) => {
                  // 打开时当前项目的列表不在可见范围内就滚过去（当前位置已在「最近」里勾着就不动）
                  if (scrolled.current) return;
                  scrolled.current = true;
                  if (rows.some((row) => row.type === 'recent' && row.column.id === selected.columnId)) return;
                  const index = rows.findIndex((row) => row.type === 'project' && row.open);
                  if (index < 0) return;
                  const project = rows[index];
                  const columns = project.type === 'project' ? project.project.columns.length : 0;
                  const bottom = offsets[index] + HEIGHT.project + columns * HEIGHT.column;
                  const visible = event.nativeEvent.layout.height;
                  if (bottom > visible) listRef.current?.scrollToOffset({ offset: Math.min(offsets[index], bottom - visible + spacing.md), animated: false });
                }}
                ListEmptyComponent={<Text style={[typography.subhead, styles.empty, { color: colors.text3 }]}>{t('暂无')}</Text>}
                renderItem={({ item: row }) => {
                  if (row.type === 'header') {
                    return <Text style={[typography.footnote, styles.header, { color: colors.text3 }]}>{row.label}</Text>;
                  }
                  if (row.type === 'recent') {
                    return (
                      <Pressable onPress={() => pick(row.project, row.column)} style={({ pressed: down }) => [styles.recent, down && { backgroundColor: colors.fillPressed }]}>
                        <View style={[styles.folder, { backgroundColor: colors.fill }]}>
                          <Icon icon={FolderKanban} color={colors.text2} size={16} />
                        </View>
                        <View style={styles.main}>
                          <Text style={[typography.body, { color: colors.text }]} numberOfLines={1}>{row.project.name}</Text>
                          <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={1}>{row.column.name}</Text>
                        </View>
                        {row.column.id === selected.columnId && <Icon icon={Check} color={colors.primaryText} size={20} />}
                      </Pressable>
                    );
                  }
                  if (row.type === 'project') {
                    const single = row.project.columns.length === 1;
                    return (
                      <Pressable onPress={() => !word && pressProject(row.project)} style={({ pressed: down }) => [styles.project, down && !word && { backgroundColor: colors.fillPressed }]}>
                        <Highlight
                          text={row.project.name}
                          word={word}
                          colors={colors}
                          style={[typography.body, styles.main, { color: colors.text }, row.open && styles.open]}
                        />
                        {single && !word
                          ? (
                            <>
                              <Text style={[typography.footnote, { color: colors.text3 }]}>{t('仅 1 个列表')}</Text>
                              {row.project.columns[0].id === selected.columnId && <Icon icon={Check} color={colors.primaryText} size={20} />}
                            </>
                          )
                          : !word && <Chevron open={row.open} colors={colors} />}
                      </Pressable>
                    );
                  }
                  return (
                    <Animated.View entering={FadeIn.duration(180)}>
                      <Pressable
                        onPress={() => pick(row.project, row.column)}
                        style={({ pressed: down }) => [styles.column, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
                      >
                        <Highlight text={row.column.name} word={word} colors={colors} style={[typography.callout, styles.main, { color: colors.text }]} />
                        {row.column.id === selected.columnId && <Icon icon={Check} color={colors.primaryText} size={20} />}
                      </Pressable>
                    </Animated.View>
                  );
                }}
              />
            )}
          </>
        );
      }}
    </BottomSheet>
  );
}

/** 展开时转向下 */
function Chevron({ open, colors }: { open: boolean; colors: Colors }) {
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: withTiming(open ? '90deg' : '0deg', { duration: 180 }) }] }));
  return (
    <Animated.View style={style}>
      <Icon icon={ChevronRight} color={colors.text3} size={18} />
    </Animated.View>
  );
}

/** 搜索命中的文字用品牌色 */
function Highlight({ text, word, colors, style }: { text: string; word: string; colors: Colors; style: object }) {
  const at = word ? text.toLowerCase().indexOf(word) : -1;
  if (at < 0) return <Text style={style} numberOfLines={1}>{text}</Text>;
  return (
    <Text style={style} numberOfLines={1}>
      {text.slice(0, at)}
      <Text style={{ color: colors.primaryText }}>{text.slice(at, at + word.length)}</Text>
      {text.slice(at + word.length)}
    </Text>
  );
}

const styles = StyleSheet.create({
  search: { marginHorizontal: spacing.page, marginBottom: spacing.sm },
  loading: { minHeight: 120, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingHorizontal: spacing.page },
  errorText: { textAlign: 'center' },
  retry: { paddingHorizontal: spacing.md, height: 32, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  empty: { paddingVertical: spacing.xxl, textAlign: 'center' },
  header: { height: HEIGHT.header, paddingTop: spacing.md, paddingHorizontal: spacing.page },
  recent: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, height: HEIGHT.recent, paddingHorizontal: spacing.page },
  folder: { width: 32, height: 32, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
  main: { flex: 1 },
  project: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: HEIGHT.project, paddingHorizontal: spacing.page },
  open: { fontWeight: '600' },
  column: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: HEIGHT.column, paddingLeft: spacing.page + spacing.lg, paddingRight: spacing.page },
});
