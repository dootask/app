import { Check, ChevronLeft, ChevronRight, Search } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Avatar, userAvatarColor } from '../../ui/Avatar';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import type { WebMember, WebUser } from './message/types';

export const TODO_SET_TEXTS = [
  '设置待办', '确定', '所有成员', '指定成员', '自己', '选择成员', '搜索成员', '完成', '提醒时间', '不提醒', '1 小时后', '今晚 20:00', '明早 9:00', '自定义',
  '今天', '明天', '后天', '(*)月(*)日', '加载失败', '暂无',
] as const;

type Remind = 'none' | '1h' | 'tonight' | 'tomorrow' | 'custom';
const REMINDS: { key: Remind; label: string }[] = [
  { key: 'none', label: '不提醒' },
  { key: '1h', label: '1 小时后' },
  { key: 'tonight', label: '今晚 20:00' },
  { key: 'tomorrow', label: '明早 9:00' },
  { key: 'custom', label: '自定义' },
];

/** 自定义提醒可选多少天、每天按多少分钟一档 */
const CUSTOM_DAYS = 14;
const SLOT_MINUTES = 30;
const SLOTS = (24 * 60) / SLOT_MINUTES;
/** 时间档宽度与间距（滚到选中档用） */
const SLOT_WIDTH = 64;
const SLOT_GAP = spacing.sm;

export interface TodoSetting {
  type: 'all' | 'user';
  userids: number[];
  /** 预设，或自定义的「年-月-日 时:分」，空为不提醒 */
  remind: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

function dayDate(day: number): Date {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + day);
  return date;
}

function dayLabel(day: number): string {
  if (day < 3) return t(['今天', '明天', '后天'][day]);
  const date = dayDate(day);
  return t('(*)月(*)日', date.getMonth() + 1, date.getDate());
}

/** 今天已过去的时间档（含当前档）不能选 */
function firstOpenSlot(): number {
  const now = new Date();
  return Math.floor((now.getHours() * 60 + now.getMinutes()) / SLOT_MINUTES) + 1;
}

function slotLabel(slot: number): string {
  const minutes = slot * SLOT_MINUTES;
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** 时间档行滚到让该档露在左侧第二个位置 */
function slotOffset(slot: number) {
  return { x: Math.max(0, (slot - 1) * (SLOT_WIDTH + SLOT_GAP)), y: 0 };
}

/** 默认的自定义时间：今天下一档，今天已没有可选档时明早 9:00 */
function defaultCustom(): { day: number; slot: number } {
  const slot = firstOpenSlot();
  return slot < SLOTS ? { day: 0, slot } : { day: 1, slot: (9 * 60) / SLOT_MINUTES };
}

/**
 * 设置待办弹窗：所有成员或指定成员（会话里的人、消息 @ 到的人可一键勾选）+ 可选提醒时间
 */
export function TodoSetSheet({ userId, quick, users, loadMembers, colors, onSubmit, onClose }: {
  userId: number;
  /** 一键勾选的人：自己、单聊对方、消息 @ 到的人 */
  quick: Promise<number[]>;
  users: Record<number, WebUser>;
  loadMembers: () => Promise<WebMember[]>;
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
    const remindValue = remind === 'none'
      ? ''
      : remind === 'custom'
        ? (() => {
          const date = dayDate(custom.day);
          return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${slotLabel(custom.slot)}`;
        })()
        : remind;
    setSubmitting(true);
    onSubmit({ type, userids: type === 'user' ? selected : [], remind: remindValue })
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
                  <Avatar key={user?.userimg} uri={user?.userimg} name={user?.nickname ?? ''} color={userAvatarColor(userid)} size={32} />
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
        <View style={styles.chips}>
          {REMINDS.map((item) => (
            <Chip key={item.key} label={t(item.label)} active={remind === item.key} colors={colors} onPress={() => setRemind(item.key)} />
          ))}
        </View>
        {remind === 'custom' && <CustomTime value={custom} colors={colors} onChange={setCustom} />}
      </ScrollView>
    </BottomSheet>
  );
}

function CheckMark({ checked, colors }: { checked: boolean; colors: Colors }) {
  return (
    <View style={[styles.check, checked ? { backgroundColor: colors.primary, borderColor: colors.primary } : { borderColor: colors.text4 }]}>
      {checked && <Icon icon={Check} color={colors.surface} size={14} />}
    </View>
  );
}

function Chip({ label, active, disabled, width, colors, onPress }: {
  label: string; active: boolean; disabled?: boolean; width?: number; colors: Colors; onPress: () => void;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed: down }) => [
        styles.chip,
        width !== undefined && { width },
        { backgroundColor: active ? colors.primarySoft : colors.fill, borderColor: active ? colors.primary : 'transparent' },
        down && { opacity: pressed.iconOpacity },
      ]}
    >
      <Text style={[typography.subhead, { color: disabled ? colors.text4 : active ? colors.primaryText : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * 自定义提醒时间：日期一行、时间一行，左右滑动选择；今天已过去的时间不能选
 */
function CustomTime({ value, colors, onChange }: {
  value: { day: number; slot: number }; colors: Colors; onChange: (value: { day: number; slot: number }) => void;
}) {
  const openSlot = value.day === 0 ? firstOpenSlot() : 0;
  const slotsRef = useRef<ComponentRef<typeof ScrollView>>(null);
  // 打开时停在选中的时间档
  const [initialOffset] = useState(() => slotOffset(value.slot));
  // 换日期时把选中的时间滚到可见处（今天会跳过已过去的时间档）
  const pickDay = (day: number) => {
    const slot = day === 0 ? Math.max(value.slot, firstOpenSlot()) : value.slot;
    onChange({ day, slot });
    slotsRef.current?.scrollTo({ ...slotOffset(slot), animated: true });
  };

  return (
    <View style={styles.custom}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
        {Array.from({ length: CUSTOM_DAYS }, (_, day) => (
          <Chip
            key={day}
            label={dayLabel(day)}
            active={value.day === day}
            colors={colors}
            onPress={() => pickDay(day)}
          />
        ))}
      </ScrollView>
      <ScrollView
        ref={slotsRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentOffset={initialOffset}
        contentContainerStyle={styles.strip}
      >
        {Array.from({ length: SLOTS }, (_, slot) => (
          <Chip
            key={slot}
            label={slotLabel(slot)}
            width={SLOT_WIDTH}
            active={value.slot === slot}
            disabled={slot < openSlot}
            colors={colors}
            onPress={() => onChange({ day: value.day, slot })}
          />
        ))}
      </ScrollView>
    </View>
  );
}

/**
 * 从会话成员里勾选指定成员（可搜索）
 */
function MemberPicker({ members, failed, selected, colors, onToggle, onBack }: {
  members: WebMember[] | null; failed: boolean; selected: number[]; colors: Colors;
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
      right={(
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
            style={[typography.body, styles.searchInput, { color: colors.text }]}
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
                <Avatar key={item.userimg} uri={item.userimg} name={item.nickname} color={userAvatarColor(item.userid)} size={32} />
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
  custom: { gap: spacing.sm },
  strip: { gap: SLOT_GAP, paddingHorizontal: spacing.page },
  pickBody: { flex: 1, gap: spacing.sm },
  search: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 36, marginHorizontal: spacing.page, paddingHorizontal: spacing.md, borderRadius: radius.block },
  searchInput: { flex: 1, paddingVertical: 0 },
  pickList: { flex: 1 },
  placeholder: { paddingVertical: spacing.xxl, textAlign: 'center', alignSelf: 'center' },
});
