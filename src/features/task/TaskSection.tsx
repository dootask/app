import type { LucideIcon } from 'lucide-react-native';
import { forwardRef, type ComponentRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { UserAvatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import type { WebUser } from '../dialog/message/types';

/**
 * 任务页的分组：标题（可带数量）与右侧的操作按钮，下面是圆角卡片
 */
export function TaskSection({ title, count, action, colors, children }: {
  title: string;
  count?: number;
  action?: ReactNode;
  colors: Colors;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text style={[typography.footnote, styles.title, { color: colors.text3 }]} numberOfLines={1}>
          {count ? `${title} ${count}` : title}
        </Text>
        {action}
      </View>
      <View style={[styles.card, { backgroundColor: colors.surface }]}>{children}</View>
    </View>
  );
}

/** 分组标题右侧的图标按钮 */
export const SectionButton = forwardRef<ComponentRef<typeof View>, {
  icon: LucideIcon; label: string; colors: Colors; disabled?: boolean; onPress: () => void;
}>(function SectionButton({ icon, label, colors, disabled, onPress }, ref) {
  return (
    <Pressable
      ref={ref}
      hitSlop={10}
      disabled={disabled}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed: down }) => [styles.button, down && { opacity: pressed.iconOpacity }]}
    >
      <Icon icon={icon} color={disabled ? colors.text4 : colors.text2} size={18} />
    </Pressable>
  );
});

/** 卡片里行与行之间的分隔线，left 为左侧缩进 */
export function RowSeparator({ left, colors }: { left: number; colors: Colors }) {
  return <View style={[styles.separator, { marginLeft: left, backgroundColor: colors.separator }]} />;
}

/** 卡片最后的「添加……」行 */
export function AddRow({ icon, label, colors, onPress }: { icon: LucideIcon; label: string; colors: Colors; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.add, down && { backgroundColor: colors.fillPressed }]}>
      <Icon icon={icon} color={colors.primaryText} size={20} />
      <Text style={[typography.callout, { color: colors.primaryText }]}>{label}</Text>
    </Pressable>
  );
}

/** 底部弹窗里的设置行：图标、名称，右侧是值 */
export function SheetRow({ icon, label, danger, disabled, colors, onPress, children }: {
  icon: LucideIcon; label: string; danger?: boolean; disabled?: boolean; colors: Colors; onPress: () => void; children?: ReactNode;
}) {
  return (
    <Pressable disabled={disabled} onPress={onPress} style={({ pressed: down }) => [styles.sheetRow, down && { backgroundColor: colors.fillPressed }]}>
      <Icon icon={icon} color={danger ? colors.danger : colors.text3} size={20} />
      <Text style={[typography.callout, styles.label, { color: danger ? colors.danger : colors.text2 }]} numberOfLines={1}>{label}</Text>
      <View style={styles.content}>{children}</View>
    </Pressable>
  );
}

/** SheetRow 之间分隔线的缩进 */
export const SHEET_ROW_INDENT = spacing.lg + 20 + spacing.md;

/** 叠在一起的成员头像（小号），最多 max 个 */
export function AvatarStack({ ids, users, max }: { ids: number[]; users: Record<number, WebUser>; max: number }) {
  return (
    <View style={styles.avatars}>
      {ids.slice(0, max).map((userid, index) => {
        const user = users[userid];
        return (
          <View key={userid} style={index > 0 && styles.overlap}>
            <UserAvatar userid={userid} uri={user?.userimg} name={user?.nickname ?? ''} bot={user?.bot} size={20} />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginHorizontal: spacing.page, gap: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, paddingHorizontal: spacing.lg, minHeight: 24 },
  title: { flex: 1 },
  button: { padding: 2 },
  card: { borderRadius: radius.card, overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  label: { flexShrink: 0 },
  content: { flex: 1, alignItems: 'flex-end' },
  avatars: { flexDirection: 'row', alignItems: 'center' },
  overlap: { marginLeft: -6 },
  add: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.lg },
});
