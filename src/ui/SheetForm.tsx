import { Plus, X, type LucideIcon } from 'lucide-react-native';
import { Children, Fragment, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { UserAvatar } from './Avatar';
import { t } from './i18n';
import { Icon } from './Icon';
import { pressed, radius, spacing, typography, type Colors } from './tokens';

/**
 * 底部表单弹窗的公共部件（docs/native-ui-spec.md §5「底部表单弹窗」）
 * - 右上确认 SheetAction、小标题 SheetLabel、行组卡片 SheetCard、输入框列表末尾的「添加」SheetAdd、成员头像条 SheetMembers
 * - 弹窗内容用 sheetForm.body，组与组之间只靠间距（和小标题）分开，不用分割线、底色带；左右边距由各元素自己留（sheetForm.inset）
 */

/** 右上确认（「创建」「发送」「确定」）：常规字号加粗主题色（color 可换成危险色等），不能点时灰字，提交中转圈 */
export function SheetAction({ label, disabled, busy, color, colors, onPress }: {
  label: string;
  disabled?: boolean;
  busy?: boolean;
  color?: string;
  colors: Colors;
  onPress: () => void;
}) {
  return (
    <Pressable
      disabled={disabled || busy}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}
    >
      {busy
        ? <ActivityIndicator size="small" color={colors.primary} />
        : <Text style={[typography.body, styles.action, { color: disabled ? colors.text4 : color ?? colors.primaryText }]}>{label}</Text>}
    </Pressable>
  );
}

/** 分组小标题：小号灰字与内容左对齐，离上一组稍远、离自己的内容稍近；right 为右侧的操作（如「清空」） */
export function SheetLabel({ label, right, colors }: { label: string; right?: ReactNode; colors: Colors }) {
  return (
    <View style={styles.label}>
      <Text style={[typography.footnote, styles.labelText, { color: colors.text3 }]} numberOfLines={1}>{label}</Text>
      {right}
    </View>
  );
}

/**
 * 一组行（开关、设置项、操作）：灰底圆角卡片，与灰底输入框同一种样子；行间自动加细线
 * indent：细线的左缩进，与行文字左缘对齐（默认对齐不带图标的行）
 */
export function SheetCard({ indent = spacing.lg, colors, children }: { indent?: number; colors: Colors; children: ReactNode }) {
  return (
    <View style={[styles.card, { backgroundColor: colors.fill }]}>
      {Children.toArray(children).map((row, index) => (
        <Fragment key={index}>
          {index > 0 && <View style={[styles.separator, { marginLeft: indent, backgroundColor: colors.separator }]} />}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

/** 一列输入框末尾的「添加选项」「添加」：主题色加号 + 文字，与输入框同高、文字与输入框文字对齐 */
export function SheetAdd({ label, icon = Plus, colors, onPress }: { label: string; icon?: LucideIcon; colors: Colors; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.add, down && { backgroundColor: colors.fillPressed }]}>
      <Icon icon={icon} color={colors.primaryText} size={18} />
      <Text style={[typography.body, { color: colors.primaryText }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * 成员头像条（建群的群成员、会议的邀请成员）：小标题，横排头像 + 名字，末尾虚线「添加」
 * 点头像移出；locked 的人（如自己）不带 ×、点不动
 */
export function SheetMembers({ label, members, locked, colors, onRemove, onAdd }: {
  label: string;
  members: { userid: number; userimg?: string; nickname?: string }[];
  locked?: number;
  colors: Colors;
  onRemove: (userid: number) => void;
  onAdd: () => void;
}) {
  return (
    <View style={styles.membersBlock}>
      <SheetLabel label={label} colors={colors} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.members} keyboardShouldPersistTaps="handled">
        {members.map((user) => (
          <Pressable
            key={user.userid}
            disabled={user.userid === locked}
            onPress={() => onRemove(user.userid)}
            style={({ pressed: down }) => [styles.member, down && { opacity: pressed.iconOpacity }]}
          >
            <UserAvatar uri={user.userimg} name={user.nickname ?? ''} size={MEMBER_SIZE} />
            {user.userid !== locked && (
              <View style={[styles.remove, { backgroundColor: colors.text3, borderColor: colors.surface }]}>
                <Icon icon={X} color={colors.surface} size={10} />
              </View>
            )}
            <Text style={[typography.caption, styles.memberName, { color: colors.text2 }]} numberOfLines={1}>{user.nickname ?? ''}</Text>
          </Pressable>
        ))}
        <Pressable onPress={onAdd} style={({ pressed: down }) => [styles.member, down && { opacity: pressed.iconOpacity }]}>
          <View style={[styles.memberAdd, { borderColor: colors.text4 }]}>
            <Icon icon={Plus} color={colors.text2} size={22} />
          </View>
          <Text style={[typography.caption, styles.memberName, { color: colors.text2 }]} numberOfLines={1}>{t('添加')}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const MEMBER_SIZE = 48;

export const sheetForm = StyleSheet.create({
  /** 弹窗内容：组间距、底部留白 */
  body: { paddingBottom: spacing.lg, gap: spacing.md },
  /** 非通栏元素（输入框、标签组等）的左右边距 */
  inset: { marginHorizontal: spacing.page },
});

const styles = StyleSheet.create({
  action: { fontWeight: '600' },
  label: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, marginHorizontal: spacing.page, marginTop: spacing.xs, marginBottom: -spacing.xs },
  labelText: { flexShrink: 1 },
  add: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 44, paddingHorizontal: spacing.lg, borderRadius: radius.block },
  // 小标题到头像的距离与弹窗里其他小标题到内容的一样（间距 + SheetLabel 的负下边距）
  membersBlock: { gap: spacing.md },
  members: { gap: spacing.md, paddingHorizontal: spacing.page },
  member: { width: MEMBER_SIZE + spacing.sm, alignItems: 'center', gap: spacing.xs },
  memberAdd: { width: MEMBER_SIZE, height: MEMBER_SIZE, borderRadius: MEMBER_SIZE / 2, borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  remove: { position: 'absolute', top: 0, right: 0, width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  memberName: { maxWidth: MEMBER_SIZE + spacing.sm },
  card: { marginHorizontal: spacing.page, borderRadius: radius.block, overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth },
});
