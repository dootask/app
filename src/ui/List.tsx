import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { Children, Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { Icon } from './Icon';
import { size, spacing, typography, type Colors } from './tokens';

/** 行左侧图标占的宽度（图标 22 + 间距 12），分隔线从文字左缘开始 */
const ICON_INSET = 22 + spacing.md;

/**
 * 设置、资料页的一组：通栏白底，与上一块之间隔一条底色带（与任务详情的分组一致），
 * 行间发丝线内缩到文字左缘（docs/native-ui-spec.md §5 列表行）
 * icons：组内的行带左侧图标（决定分隔线内缩）
 * hint：标题是表单的填写提示（如「请选择举报类型」），用灰色小字，不当分组标题加粗
 */
export function ListSection({ title, footer, icons, hint, first, colors, children }: {
  title?: string; footer?: string; icons?: boolean; hint?: boolean;
  /** 页面第一组：紧贴标题栏，不要顶部的底色带 */
  first?: boolean;
  colors: Colors; children: ReactNode;
}) {
  const rows = Children.toArray(children);
  if (rows.length === 0) return null;
  return (
    <View style={[styles.section, first && styles.first, { borderTopColor: colors.bg, backgroundColor: colors.surface }]}>
      {!!title && (
        <Text style={hint ? [typography.footnote, styles.sectionHint, { color: colors.text3 }] : [styles.sectionTitle, { color: colors.text }]} numberOfLines={1}>
          {title}
        </Text>
      )}
      {rows.map((row, index) => (
        <Fragment key={index}>
          {index > 0 && <View style={[styles.separator, { marginLeft: spacing.lg + (icons ? ICON_INSET : 0), backgroundColor: colors.separator }]} />}
          {row}
        </Fragment>
      ))}
      {!!footer && <Text style={[typography.footnote, styles.sectionFooter, { color: colors.text3 }]}>{footer}</Text>}
    </View>
  );
}

/**
 * 菜单式底部弹窗（操作菜单、翻译）里组与组之间的分隔线：细线左右各留 20（与菜单行文字页边距对齐、不碰弹窗边缘），上下各留 6
 * 只放在两组之间，弹窗首尾不放；表单弹窗不用它，行组装进 SheetCard
 */
export function MenuDivider({ colors }: { colors: Colors }) {
  return <View style={[styles.menuDivider, { backgroundColor: colors.separator }]} />;
}

/**
 * 列表行：左侧图标，主 / 副文字，右侧值、开关、箭头之一
 * 有 onSwitch 为开关行（点整行也切换）；danger 为居中红字的危险操作
 */
export function ListRow({ icon, label, detail, value, trailing, chevron, switchValue, onSwitch, danger, disabled, colors, onPress, onLongPress }: {
  icon?: LucideIcon; label: string; detail?: string; value?: string;
  /** 值左侧的附加内容（如颜色点） */
  trailing?: ReactNode;
  chevron?: boolean; switchValue?: boolean; onSwitch?: (value: boolean) => void;
  danger?: boolean; disabled?: boolean; colors: Colors;
  onPress?: () => void; onLongPress?: () => void;
}) {
  const toggle = onSwitch ? () => onSwitch(!switchValue) : undefined;
  const press = onPress ?? toggle;
  return (
    <Pressable
      disabled={disabled || (!press && !onLongPress)}
      onPress={press}
      onLongPress={onLongPress}
      style={({ pressed: down }) => [styles.row, { minHeight: detail ? size.rowDouble : size.rowSingle }, down && { backgroundColor: colors.fillPressed }]}
    >
      {!!icon && <Icon icon={icon} color={disabled ? colors.text4 : danger ? colors.danger : colors.text2} size={22} />}
      <View style={styles.texts}>
        <Text
          style={[typography.body, { color: disabled ? colors.text4 : danger ? colors.danger : colors.text }, danger && !icon && styles.center]}
          numberOfLines={1}
        >
          {label}
        </Text>
        {!!detail && <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={2}>{detail}</Text>}
      </View>
      {trailing}
      {!!value && <Text style={[typography.callout, styles.value, { color: colors.text3 }]} numberOfLines={1}>{value}</Text>}
      {onSwitch && (
        <Switch value={!!switchValue} disabled={disabled} onValueChange={onSwitch} trackColor={{ true: colors.primary }} />
      )}
      {chevron && <Icon icon={ChevronRight} color={colors.text4} size={18} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { borderTopWidth: spacing.sm, paddingVertical: spacing.xs },
  first: { borderTopWidth: 0 },
  menuDivider: { height: StyleSheet.hairlineWidth, marginHorizontal: spacing.xl, marginVertical: 6 },
  sectionHint: { marginHorizontal: spacing.page, marginTop: spacing.sm, marginBottom: spacing.xs },
  sectionTitle: { marginHorizontal: spacing.page, marginTop: spacing.sm, marginBottom: spacing.xs, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  sectionFooter: { marginHorizontal: spacing.page, marginTop: spacing.xs, marginBottom: spacing.sm },
  separator: { height: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  texts: { flex: 1, gap: 2 },
  center: { textAlign: 'center' },
  value: { maxWidth: '50%' },
});
