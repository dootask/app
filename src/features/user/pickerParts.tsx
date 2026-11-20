import { Check, ChevronRight, ChevronUp, Lock, X, type LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, FlatList, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { DialogAvatar, UserAvatar } from '../../ui/Avatar';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { type Colors, pressed, radius, spacing, typography } from '../../ui/tokens';
import type { Candidate } from '../dialog/info/api';
import type { PickGroup } from './pickerApi';

/** 列表行的固定高度（字母索引按它算位置） */
export const ROW_HEIGHT = 64;
export const HEADER_HEIGHT = 28;
const STACK_SIZE = 32 as const;
const STACK_MAX = 3;
/** 已选列表最多占屏幕高度的比例 */
const SELECTED_MAX = 0.62;

/** 选中的人（ai 为 AI 机器人） */
export type PickedUser = Candidate & { sub?: string; ai?: boolean };
/** 选中的一项：人，选会话时也可以是群 */
export type Picked = PickedUser | PickGroup;

export function isGroup(item: Picked): item is PickGroup {
  return 'dialogId' in item;
}

/** 选中项的标识，同转发目标："u:用户id" / "d:会话id" */
export function pickKey(item: Picked) {
  return isGroup(item) ? `d:${item.dialogId}` : `u:${item.userid}`;
}

export function pickName(item: Picked) {
  return isGroup(item) ? item.name : item.nickname;
}

export function PickAvatar({ item, size }: { item: Picked; size: 32 | 40 }) {
  return isGroup(item)
    ? <DialogAvatar uri={item.avatar} groupType={item.groupType} size={size} />
    : <UserAvatar uri={item.userimg} name={item.nickname} size={size} />;
}

/** 副标题：人为部门等，群为人数 */
function pickSub(item: Picked) {
  return isGroup(item) ? t('(*) 人', item.people) : item.sub;
}

/** 名字里的关键词用主色标出 */
export function Highlight({ text, word, colors }: { text: string; word: string; colors: Colors }) {
  const index = word ? text.toLowerCase().indexOf(word.toLowerCase()) : -1;
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <Text style={{ color: colors.primaryText }}>{text.slice(index, index + word.length)}</Text>
      {text.slice(index + word.length)}
    </>
  );
}

/** 勾选圈：多选为打勾，单选为圆点；锁定为锁 */
function Tick({ on, single, locked, colors }: { on: boolean; single: boolean; locked: boolean; colors: Colors }) {
  if (locked) {
    return (
      <View style={styles.tickBox}>
        <Icon icon={Lock} color={colors.text3} size={18} />
      </View>
    );
  }
  if (single) {
    return <View style={[styles.tick, { borderColor: on ? colors.primary : colors.text4 }, on && styles.radioOn]} />;
  }
  return (
    <View style={[styles.tick, on ? { backgroundColor: colors.primary, borderColor: colors.primary } : { borderColor: colors.text4 }]}>
      {on && <Icon icon={Check} color="#FFFFFF" size={14} />}
    </View>
  );
}

/** 一个人或群：选中整行铺浅主色；不可选的（reason 不为 undefined）变淡，有原因时显示原因；锁定的显示为锁 */
export function PickRow({ item, word, on, single, locked, reason, colors, onPress }: {
  item: Picked;
  word: string;
  on: boolean;
  single: boolean;
  locked: boolean;
  reason?: string;
  colors: Colors;
  onPress: () => void;
}) {
  const off = reason !== undefined;
  const sub = reason || pickSub(item);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed: down }) => [styles.row, (on || locked) && { backgroundColor: colors.rowHighlight }, down && !locked && { backgroundColor: colors.fillPressed }]}
    >
      <View style={[styles.rowMain, off && styles.dim]}>
        <PickAvatar item={item} size={40} />
        <View style={styles.texts}>
          <Text style={[typography.body, { color: colors.text }]} numberOfLines={1}>
            <Highlight text={pickName(item)} word={word} colors={colors} />
          </Text>
          {!!sub && <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={1}>{sub}</Text>}
        </View>
      </View>
      {!off && <Tick on={on || locked} single={single} locked={locked} colors={colors} />}
    </Pressable>
  );
}

/** 已选人数角标 */
function Badge({ count, colors }: { count: number; colors: Colors }) {
  return (
    <View style={[styles.badge, { backgroundColor: colors.primarySoft }]}>
      <Text style={[typography.caption, styles.badgeText, { color: colors.primaryText }]}>{count}</Text>
    </View>
  );
}

/** 方形彩色图标块 */
function Tile({ icon, color, size }: { icon: LucideIcon; color: string; size: number }) {
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: size / 4, backgroundColor: color }]}>
      <Icon icon={icon} color="#FFFFFF" size={Math.round(size * 0.55)} />
    </View>
  );
}

/** 部门或项目：点进去是其成员 */
export function SourceRow({ name, count, badge, icon, color, level, word, colors, onPress }: {
  name: string;
  count: number;
  badge: number;
  icon: LucideIcon;
  color: string;
  level: number;
  word: string;
  colors: Colors;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
      <View style={[styles.rowMain, { paddingLeft: Math.min(level, 3) * spacing.lg }]}>
        <Tile icon={icon} color={color} size={36} />
        <View style={styles.texts}>
          <Text style={[typography.body, { color: colors.text }]} numberOfLines={1}>
            <Highlight text={name} word={word} colors={colors} />
          </Text>
          <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={1}>{t('(*) 人', count)}</Text>
        </View>
      </View>
      {badge > 0 && <Badge count={badge} colors={colors} />}
      <Icon icon={ChevronRight} color={colors.text4} size={18} />
    </Pressable>
  );
}

export interface Entry {
  key: string;
  name: string;
  icon: LucideIcon;
  color: string;
  count?: number;
  badge: number;
}

/** 首页入口：全部成员、按部门、按项目 */
export function EntryPanel({ entries, colors, onPress }: { entries: Entry[]; colors: Colors; onPress: (key: string) => void }) {
  return (
    <View style={[styles.panel, { backgroundColor: colors.fill }]}>
      {entries.map((entry, index) => (
        <Pressable
          key={entry.key}
          onPress={() => onPress(entry.key)}
          style={({ pressed: down }) => [styles.entry, down && { backgroundColor: colors.fillPressed }]}
        >
          <Tile icon={entry.icon} color={entry.color} size={32} />
          <View style={[styles.entryMain, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator }]}>
            <Text style={[typography.body, styles.texts, { color: colors.text }]} numberOfLines={1}>{entry.name}</Text>
            {entry.badge > 0
              ? <Badge count={entry.badge} colors={colors} />
              : entry.count !== undefined && <Text style={[typography.subhead, { color: colors.text3 }]}>{entry.count}</Text>}
            <Icon icon={ChevronRight} color={colors.text4} size={18} />
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** 分节标题 */
export function SectionHeader({ title, colors }: { title: string; colors: Colors }) {
  return (
    <View style={[styles.header, { backgroundColor: colors.surface }]}>
      <Text style={[typography.footnote, styles.headerText, { color: colors.text3 }]}>{title}</Text>
    </View>
  );
}

/** 成员页顶部：人数与已选数，右边全选 */
export function MemberBar({ text, pill, colors }: {
  text: string;
  pill: { count: number; on: boolean; loading: boolean; onPress: () => void } | null;
  colors: Colors;
}) {
  return (
    <View style={styles.memberBar}>
      <Text style={[typography.footnote, styles.texts, { color: colors.text3 }]} numberOfLines={1}>{text}</Text>
      {pill && (
        <Pressable
          disabled={pill.loading}
          onPress={pill.onPress}
          style={({ pressed: down }) => [styles.pill, { backgroundColor: pill.on ? colors.primarySoft : colors.fill }, down && { opacity: pressed.iconOpacity }]}
        >
          {pill.loading
            ? <ActivityIndicator size="small" color={colors.text3} />
            : (
              <>
                {pill.on && <Icon icon={Check} color={colors.primaryText} size={14} />}
                <Text style={[typography.footnote, styles.pillText, { color: pill.on ? colors.primaryText : colors.text2 }]}>
                  {pill.on ? t('已全选') : t('全选(*)人', pill.count)}
                </Text>
              </>
            )}
        </Pressable>
      )}
    </View>
  );
}

/** 底部栏：已选头像串（点开已选列表）与确定 */
export function PickerFooter({ selected, max, dialogs, canSubmit, submitting, bottom, colors, onOpen, onSubmit }: {
  selected: Picked[];
  max?: number;
  /** 可选群（转发、发送任务）：上限按「项」说 */
  dialogs: boolean;
  canSubmit: boolean;
  submitting: boolean;
  bottom: number;
  colors: Colors;
  onOpen: () => void;
  onSubmit: () => void;
}) {
  const recent = selected.slice(-STACK_MAX).reverse();
  const more = selected.length - recent.length;
  // 没选时提示上限（同网页），单选或不限时留空
  let label = max && max > 1 ? t(dialogs ? '最多可选(*)项' : '最多可选(*)人', max) : '';
  if (selected.length > 0) {
    label = max === 1 ? `${t('已选')} ${pickName(selected[0])}` : `${t('已选')} ${selected.length}${max ? ` / ${max}` : ''}`;
  }
  return (
    <View style={[styles.footer, { paddingBottom: bottom, borderTopColor: colors.separator, backgroundColor: colors.surface }]}>
      <Pressable
        disabled={selected.length === 0}
        onPress={onOpen}
        hitSlop={8}
        style={({ pressed: down }) => [styles.stackWrap, down && { opacity: pressed.iconOpacity }]}
      >
        {recent.length > 0 && (
          <View style={styles.stack}>
            {recent.map((item, index) => (
              <View key={pickKey(item)} style={[styles.stackItem, { borderColor: colors.surface }, index > 0 && styles.stackOverlap]}>
                <PickAvatar item={item} size={STACK_SIZE} />
              </View>
            ))}
            {more > 0 && (
              <View style={[styles.stackItem, styles.stackOverlap, styles.more, { borderColor: colors.surface, backgroundColor: colors.fill }]}>
                <Text style={[typography.caption, styles.moreText, { color: colors.text2 }]} allowFontScaling={false}>{`+${more}`}</Text>
              </View>
            )}
          </View>
        )}
        {!!label && <Text style={[typography.subhead, styles.stackText, { color: selected.length ? colors.text : colors.text3 }]} numberOfLines={1}>{label}</Text>}
        {selected.length > 0 && <Icon icon={ChevronUp} color={colors.text3} size={16} />}
      </Pressable>
      <Pressable
        disabled={!canSubmit || submitting}
        onPress={onSubmit}
        style={({ pressed: down }) => [styles.submit, { backgroundColor: canSubmit ? colors.primary : colors.fill }, down && { opacity: pressed.primaryOpacity }]}
      >
        {submitting
          ? <ActivityIndicator size="small" color="#FFFFFF" />
          : <Text style={[typography.callout, styles.submitText, { color: canSubmit ? '#FFFFFF' : colors.text4 }]}>{t('确定')}</Text>}
      </Pressable>
    </View>
  );
}

/** 已选列表（同网页，右上「清空」，拖下或点外面关）：逐个移出或清空，移空后自动收起；自己不在 selected 里，清空不动；locked 里的不能移出 */
export function SelectedSheet({ selected, max, locked, colors, onRemove, onClear, onClose }: {
  selected: Picked[];
  max?: number;
  locked: ReadonlySet<string>;
  colors: Colors;
  onRemove: (key: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const { height } = useWindowDimensions();
  const list = selected.slice().reverse();
  return (
    <BottomSheet
      title={`${t('已选')} ${selected.length}${max ? ` / ${max}` : ''}`}
      list
      onClose={onClose}
      left={<View />}
      right={({ close }) => (
        <Pressable
          onPress={() => {
            onClear();
            close();
          }}
          hitSlop={8}
          style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}
        >
          <Text style={[typography.callout, { color: colors.primaryText }]}>{t('清空')}</Text>
        </Pressable>
      )}
    >
      {({ bottom }) => (
        <FlatList
          data={list}
          keyExtractor={pickKey}
          style={{ maxHeight: height * SELECTED_MAX }}
          contentContainerStyle={{ paddingBottom: bottom }}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <View style={styles.rowMain}>
                <PickAvatar item={item} size={40} />
                <View style={styles.texts}>
                  <Text style={[typography.body, { color: colors.text }]} numberOfLines={1}>{pickName(item)}</Text>
                  {!!pickSub(item) && <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={1}>{pickSub(item)}</Text>}
                </View>
              </View>
              {locked.has(pickKey(item))
                ? <View style={styles.remove}><Icon icon={Lock} color={colors.text3} size={16} /></View>
                : (
                  <Pressable
                    onPress={() => onRemove(pickKey(item))}
                    hitSlop={10}
                    style={({ pressed: down }) => [styles.remove, { backgroundColor: colors.fill }, down && { opacity: pressed.iconOpacity }]}
                  >
                    <Icon icon={X} color={colors.text2} size={16} />
                  </Pressable>
                )}
            </View>
          )}
        />
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, height: ROW_HEIGHT, paddingHorizontal: spacing.page },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  dim: { opacity: 0.45 },
  texts: { flex: 1, gap: 2 },
  tick: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderWidth: 7 },
  // 锁占勾选圈同样的位置，和别的行对齐
  tickBox: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontWeight: '600' },
  tile: { alignItems: 'center', justifyContent: 'center' },
  panel: { marginHorizontal: spacing.page, marginTop: spacing.xs, marginBottom: spacing.md, borderRadius: radius.card, overflow: 'hidden' },
  entry: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.md },
  entryMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 56, paddingRight: spacing.md },
  header: { height: HEADER_HEIGHT, justifyContent: 'center', paddingHorizontal: spacing.page },
  headerText: { fontWeight: '600' },
  memberBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, height: 44, paddingHorizontal: spacing.page },
  pill: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: 30, minWidth: 64, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.pill },
  pillText: { fontWeight: '600' },
  footer: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingTop: spacing.sm, paddingHorizontal: spacing.page, borderTopWidth: StyleSheet.hairlineWidth },
  stackWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  stack: { flexDirection: 'row' },
  stackItem: { borderWidth: 2, borderRadius: STACK_SIZE / 2 + 2 },
  stackOverlap: { marginLeft: -6 },
  more: { width: STACK_SIZE + 4, height: STACK_SIZE + 4, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontWeight: '600' },
  stackText: { flexShrink: 1 },
  submit: { height: 44, minWidth: 88, paddingHorizontal: spacing.xl, borderRadius: Platform.OS === 'ios' ? 14 : 22, alignItems: 'center', justifyContent: 'center' },
  submitText: { fontWeight: '600' },
  remove: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
