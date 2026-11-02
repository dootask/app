import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { Children, Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { Icon } from './Icon';
import { radius, size, spacing, typography, type Colors } from './tokens';

/** 行左侧图标占的宽度（图标 22 + 间距 12），分隔线从文字左缘开始 */
const ICON_INSET = 22 + spacing.md;

/**
 * 分组设置页的一组：圆角卡片，行间发丝线内缩到文字左缘（docs/native-ui-spec.md §5 列表行）
 * icons：组内的行带左侧图标（决定分隔线内缩）
 */
export function ListSection({ title, footer, icons, colors, children }: {
  title?: string; footer?: string; icons?: boolean; colors: Colors; children: ReactNode;
}) {
  const rows = Children.toArray(children);
  if (rows.length === 0) return null;
  return (
    <View style={styles.section}>
      {!!title && <Text style={[typography.footnote, styles.sectionTitle, { color: colors.text3 }]}>{title}</Text>}
      <View style={[styles.card, { backgroundColor: colors.surface }]}>
        {rows.map((row, index) => (
          <Fragment key={index}>
            {index > 0 && <View style={[styles.separator, { marginLeft: spacing.lg + (icons ? ICON_INSET : 0), backgroundColor: colors.separator }]} />}
            {row}
          </Fragment>
        ))}
      </View>
      {!!footer && <Text style={[typography.footnote, styles.sectionFooter, { color: colors.text3 }]}>{footer}</Text>}
    </View>
  );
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
  section: { marginHorizontal: spacing.page, gap: spacing.sm },
  sectionTitle: { marginHorizontal: spacing.lg },
  sectionFooter: { marginHorizontal: spacing.lg },
  card: { borderRadius: radius.card, overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  texts: { flex: 1, gap: 2 },
  center: { textAlign: 'center' },
  value: { maxWidth: '50%' },
});
