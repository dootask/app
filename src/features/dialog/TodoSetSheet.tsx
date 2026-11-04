import { Check, ChevronLeft, ChevronRight, Search } from 'lucide-react-native';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { UserAvatar } from '../../ui/Avatar';
import { BottomSheet } from '../../ui/BottomSheet';
import { DateTimePicker } from '../../ui/DateTimePicker';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { type Colors, inputTypography, pressed, radius, spacing, typography } from '../../ui/tokens';
import type { WebMember, WebUser } from './message/types';
import { formatDay, formatTime } from './parts';

export const TODO_SET_TEXTS = [
  '设置待办', '确定', '所有成员', '指定成员', '自己', '选择成员', '搜索成员', '完成', '提醒时间', '不提醒', '1 小时后', '今晚 20:00', '明早 9:00', '自定义',
  '加载失败', '暂无',
] as const;

/** current：已有的提醒时间（与预设都对不上时单独一项） */
export type Remind = 'none' | '1h' | 'tonight' | 'tomorrow' | 'current' | 'custom';
const REMINDS: { key: Remind; label: string }[] = [
  { key: 'none', label: '不提醒' },
  { key: '1h', label: '1 小时后' },
  { key: 'tonight', label: '今晚 20:00' },
  { key: 'tomorrow', label: '明早 9:00' },
  { key: 'custom', label: '自定义' },
];

/** 自定义时间的默认值离现在至少多久，取整到多少分钟 */
const CUSTOM_LEAD_MS = 30 * 60 * 1000;
const CUSTOM_STEP_MS = 30 * 60 * 1000;

export interface TodoSetting {
  type: 'all' | 'user';
  userids: number[];
  /** 预设，或自定义的「年-月-日 时:分」，空为不提醒 */
  remind: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 默认的自定义时间：半小时后的下一个整点或半点 */
export function defaultCustom(): Date {
  return new Date(Math.ceil((Date.now() + CUSTOM_LEAD_MS) / CUSTOM_STEP_MS) * CUSTOM_STEP_MS);
}

/** 已有提醒时间作为自定义时间的初值；已过去时用默认值 */
export function customOf(at: number): Date {
  return at > Date.now() ? new Date(at) : defaultCustom();
}

/** 预设「今晚 20:00」「明早 9:00」此刻对应的时间，与网页 remindAt 的算法一致 */
function presetTime(remind: 'tonight' | 'tomorrow'): number {
  const now = new Date();
  if (remind === 'tomorrow') return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9).getTime();
  const tonight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 20);
  return tonight < now ? tonight.getTime() + 86400000 : tonight.getTime();
}

/** 已有提醒时间对应的选项：正好是某个预设就选它，否则为 current；没有或已过去的为 1 小时后 */
export function remindOf(at: number): Remind {
  if (at <= Date.now()) return '1h';
  return (['tonight', 'tomorrow'] as const).find((remind) => presetTime(remind) === at) ?? 'current';
}

const stamp = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;

/** 交给网页的提醒值：预设原样，已有时间与自定义为「年-月-日 时:分」，不提醒为空 */
export function remindValue(remind: Remind, custom: Date, current = 0): string {
  if (remind === 'none') return '';
  if (remind === 'current') return stamp(new Date(current));
  if (remind === 'custom') return stamp(custom);
  return remind;
}

/**
 * 设置待办弹窗：所有成员或指定成员（会话里的人、消息 @ 到的人可一键勾选）+ 可选提醒时间
 */
export function TodoSetSheet({ userId, quick, users, loadMembers, language, colors, onSubmit, onClose }: {
  userId: number;
  /** 一键勾选的人：自己、单聊对方、消息 @ 到的人 */
  quick: Promise<number[]>;
  users: Record<number, WebUser>;
  loadMembers: () => Promise<WebMember[]>;
  /** 网页的当前语言（日历用） */
  language: string;
  colors: Colors;
  /** 提交成功 resolve 后关闭；失败由调用方提示 */
  onSubmit: (setting: TodoSetting) => Promise<unknown>;
  onClose: () => void;
}) {
  const [type, setType] = useState<'all' | 'user'>('all');
  const [selected, setSelected] = useState<number[]>([]);
  const [quickIds, setQuickIds] = useState<number[]>([]);
  const [members, setMembers] = useState<WebMember[] | null>(null);
  const [membersFailed, setMembersFailed] = useState(false);
  const [picking, setPicking] = useState(false);
  const [remind, setRemind] = useState<Remind>('none');
  const [custom, setCustom] = useState(defaultCustom);
  const [submitting, setSubmitting] = useState(false);

  const quickRef = useRef(quick);
  const loadRef = useRef(loadMembers);
  useEffect(() => {
    quickRef.current.then(setQuickIds).catch(() => {});
    loadRef.current().then((list) => setMembers(list.filter((member) => !member.bot))).catch(() => setMembersFailed(true));
  }, []);

  const userOf = (userid: number): WebUser | undefined => users[userid] ?? members?.find((member) => member.userid === userid);
  // 名单：一键勾选的人在前，从成员里另选的人接在后面
  const rows = [...quickIds, ...selected.filter((userid) => !quickIds.includes(userid))];
  const toggle = (userid: number) => setSelected((list) => (list.includes(userid) ? list.filter((id) => id !== userid) : [...list, userid]));

  const canSubmit = !submitting && (type === 'all' || selected.length > 0);
  const submit = (close: () => void) => {
    setSubmitting(true);
    onSubmit({ type, userids: type === 'user' ? selected : [], remind: remindValue(remind, custom) })
      .then(close)
      .catch(() => {})
      .finally(() => setSubmitting(false));
  };

  if (picking) {
    return (
      <MemberPicker
        members={members}
        failed={membersFailed}
        selected={selected}
        colors={colors}
        onToggle={toggle}
        onBack={() => setPicking(false)}
      />
    );
  }

  return (
    <BottomSheet
      title={t('设置待办')}
      onClose={onClose}
      right={({ close }) => (
        <Pressable disabled={!canSubmit} onPress={() => submit(close)} hitSlop={8}>
          {submitting
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Text style={[typography.callout, styles.action, { color: canSubmit ? colors.primaryText : colors.text4 }]}>{t('确定')}</Text>}
        </Pressable>
      )}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={[styles.segments, { backgroundColor: colors.fill }]}>
          {(['all', 'user'] as const).map((key) => (
            <Pressable key={key} onPress={() => setType(key)} style={[styles.segment, type === key && { backgroundColor: colors.surface }]}>
              <Text style={[typography.footnote, { color: type === key ? colors.text : colors.text3 }]}>
                {t(key === 'all' ? '所有成员' : '指定成员')}
              </Text>
            </Pressable>
          ))}
        </View>

        {type === 'user' && (
          <View style={[styles.group, { backgroundColor: colors.surface2 }]}>
            {rows.map((userid) => {
              const user = userOf(userid);
              const checked = selected.includes(userid);
              return (
                <Pressable
                  key={userid}
                  onPress={() => toggle(userid)}
                  style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
                >
                  <UserAvatar userid={userid} uri={user?.userimg} name={user?.nickname ?? ''} bot={user?.bot} size={32} />
                  <Text style={[typography.body, styles.name, { color: colors.text }]} numberOfLines={1}>{user?.nickname ?? ''}</Text>
                  {userid === userId && (
                    <Text style={[typography.caption, styles.self, { color: colors.text3, backgroundColor: colors.fill }]}>{t('自己')}</Text>
                  )}
                  <CheckMark checked={checked} colors={colors} />
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => setPicking(true)}
              style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
            >
              <Text style={[typography.body, styles.name, { color: colors.primaryText }]}>{t('选择成员')}</Text>
              <Icon icon={ChevronRight} color={colors.text4} size={18} />
            </Pressable>
          </View>
        )}

        <Text style={[typography.footnote, styles.label, { color: colors.text3 }]}>{t('提醒时间')}</Text>
        <RemindOptions remind={remind} custom={custom} language={language} colors={colors} onRemind={setRemind} onCustom={setCustom} />
      </ScrollView>
    </BottomSheet>
  );
}

/**
 * 提醒时间的选项：预设一行，选「自定义」时下面展开日历与时间；withNone 时带「不提醒」，
 * current 为与预设都对不上的已有提醒时间，排在「自定义」前单独一项
 */
export function RemindOptions({ remind, custom, current = 0, withNone = true, language, colors, onRemind, onCustom }: {
  remind: Remind; custom: Date; current?: number; withNone?: boolean; language: string; colors: Colors;
  onRemind: (remind: Remind) => void; onCustom: (custom: Date) => void;
}) {
  // 日历里今天之前的日子不能选
  const [minDate] = useState(() => new Date());
  // 时间滚轮能滚到今天已过去的时刻，选到了就换成默认值
  const pickCustom = (date: Date) => onCustom(date.getTime() > Date.now() ? date : defaultCustom());
  return (
    <>
      <View style={styles.chips}>
        {REMINDS.filter((item) => withNone || item.key !== 'none').map((item) => (
          <Fragment key={item.key}>
            {item.key === 'custom' && current > 0 && (
              <Chip label={`${formatDay(current)} ${formatTime(current)}`} active={remind === 'current'} colors={colors} onPress={() => onRemind('current')} />
            )}
            <Chip label={t(item.label)} active={remind === item.key} colors={colors} onPress={() => onRemind(item.key)} />
          </Fragment>
        ))}
      </View>
      {remind === 'custom' && (
        <View style={styles.picker}>
          <DateTimePicker date={custom} minDate={minDate} language={language} colors={colors} onChange={pickCustom} />
        </View>
      )}
    </>
  );
}

function CheckMark({ checked, colors }: { checked: boolean; colors: Colors }) {
  return (
    <View style={[styles.check, checked ? { backgroundColor: colors.primary, borderColor: colors.primary } : { borderColor: colors.text4 }]}>
      {checked && <Icon icon={Check} color={colors.surface} size={14} />}
    </View>
  );
}

function Chip({ label, active, colors, onPress }: {
  label: string; active: boolean; colors: Colors; onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed: down }) => [
        styles.chip,
        { backgroundColor: active ? colors.primarySoft : colors.fill, borderColor: active ? colors.primary : 'transparent' },
        down && { opacity: pressed.iconOpacity },
      ]}
    >
      <Text style={[typography.subhead, { color: active ? colors.primaryText : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * 从会话成员里勾选指定成员（可搜索）；右上角默认「完成」即返回，right 可换成提交操作
 */
export function MemberPicker({ members, failed, selected, colors, right, onToggle, onBack }: {
  members: WebMember[] | null; failed: boolean; selected: number[]; colors: Colors; right?: ReactNode;
  onToggle: (userid: number) => void; onBack: () => void;
}) {
  const [keyword, setKeyword] = useState('');
  const list = useMemo(() => {
    const key = keyword.trim().toLowerCase();
    return key && members ? members.filter((member) => member.key.includes(key)) : members;
  }, [members, keyword]);

  return (
    <BottomSheet
      title={t('选择成员')}
      fill
      onClose={onBack}
      left={(
        <Pressable onPress={onBack} hitSlop={10} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
          <Icon icon={ChevronLeft} color={colors.text2} size={24} />
        </Pressable>
      )}
      right={right ?? (
        <Pressable onPress={onBack} hitSlop={8}>
          <Text style={[typography.callout, styles.action, { color: colors.primaryText }]}>{t('完成')}</Text>
        </Pressable>
      )}
    >
      <View style={styles.pickBody}>
        <View style={[styles.search, { backgroundColor: colors.fill }]}>
          <Icon icon={Search} color={colors.text3} size={16} />
          <TextInput
            value={keyword}
            onChangeText={setKeyword}
            placeholder={t('搜索成员')}
            placeholderTextColor={colors.text4}
            style={[inputTypography.body, styles.searchInput, { color: colors.text }]}
          />
        </View>
        {!members && !failed && <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
        {failed && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>}
        {list?.length === 0 && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('暂无')}</Text>}
        {!!list?.length && (
          <FlatList
            data={list}
            keyExtractor={(member) => String(member.userid)}
            keyboardShouldPersistTaps="handled"
            style={styles.pickList}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => onToggle(item.userid)}
                style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
              >
                <UserAvatar userid={item.userid} uri={item.userimg} name={item.nickname} bot={item.bot} size={32} />
                <Text style={[typography.body, styles.name, { color: colors.text }]} numberOfLines={1}>{item.nickname}</Text>
                <CheckMark checked={selected.includes(item.userid)} colors={colors} />
              </Pressable>
            )}
          />
        )}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: spacing.md, gap: spacing.md },
  action: { fontWeight: '600' },
  segments: { flexDirection: 'row', marginHorizontal: spacing.page, padding: 2, borderRadius: radius.block },
  segment: { flex: 1, height: 32, borderRadius: radius.block - 2, alignItems: 'center', justifyContent: 'center' },
  group: { marginHorizontal: spacing.page, borderRadius: radius.card, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  name: { flex: 1 },
  self: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill, overflow: 'hidden' },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  label: { marginHorizontal: spacing.page, marginTop: spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.page },
  chip: { height: 36, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  picker: { paddingHorizontal: spacing.page },
  pickBody: { flex: 1, gap: spacing.sm },
  search: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 36, marginHorizontal: spacing.page, paddingHorizontal: spacing.md, borderRadius: radius.block },
  searchInput: { flex: 1, paddingVertical: 0 },
  pickList: { flex: 1 },
  placeholder: { paddingVertical: spacing.xxl, textAlign: 'center', alignSelf: 'center' },
});
