import { CircleX } from 'lucide-react-native';
import { type ComponentRef, type ReactNode, type Ref, useEffect, useImperativeHandle, useRef } from 'react';
import { Pressable, StyleSheet, TextInput, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import { Icon } from './Icon';
import { LineInput } from './LineInput';
import { inputTypography, pressed, radius, spacing, useColors } from './tokens';

/**
 * 灰底输入框（底部弹窗里的名称、主题、备注等），值由外部控制
 * - 单行高 44；multiline 为多行，最低 88、最高 160 后滚动
 * - leading：左侧的标记（如序号）；clearable：有内容时右侧显示清除按钮；trailing：右侧的其他操作（如删除这一项）
 * - 文字左右各留 16，与 SheetCard 里行的文字对齐
 * - autoFocus 在挂上后的 effect 里聚焦：原生 autoFocus 会被底部弹窗打开时收键盘收掉
 */
export function FilledInput({ ref, style, leading, clearable, trailing, multiline, autoFocus, ...props }: Omit<TextInputProps, 'style' | 'placeholderTextColor'> & {
  ref?: Ref<ComponentRef<typeof TextInput>>;
  style?: StyleProp<ViewStyle>;
  leading?: ReactNode;
  clearable?: boolean;
  trailing?: ReactNode;
}) {
  const colors = useColors();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  useImperativeHandle(ref, () => input.current as ComponentRef<typeof TextInput>, []);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
    // 只在挂上时聚焦一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 不可编辑时文字灰一档，看得出改不了
  const textStyle = [styles.text, styles.input, { color: props.editable === false ? colors.text2 : colors.text }];
  return (
    <Pressable onPress={() => input.current?.focus()} style={[styles.field, multiline && styles.area, { backgroundColor: colors.fill }, style]}>
      {leading}
      {multiline
        ? <TextInput ref={input} {...props} multiline textAlignVertical="top" placeholderTextColor={colors.text4} selectionColor={colors.primary} style={[textStyle, styles.areaInput]} />
        : <LineInput ref={input} {...props} placeholderTextColor={colors.text4} selectionColor={colors.primary} style={textStyle} />}
      {clearable && !!props.value && props.editable !== false && (
        <Pressable onPress={() => props.onChangeText?.('')} hitSlop={8} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
          <Icon icon={CircleX} color={colors.text4} size={18} />
        </Pressable>
      )}
      {trailing}
    </Pressable>
  );
}

/** 多行框的总高：最低 88、最高 160（输入框本身减去上下内边距） */
const AREA_MIN = 88;
const AREA_MAX = 160;
const AREA_PADDING = spacing.sm + 2;

const styles = StyleSheet.create({
  field: { height: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, borderRadius: radius.block },
  area: { height: undefined, alignItems: 'flex-start', paddingVertical: AREA_PADDING },
  text: inputTypography.body,
  input: { flex: 1, padding: 0 },
  areaInput: { minHeight: AREA_MIN - AREA_PADDING * 2, maxHeight: AREA_MAX - AREA_PADDING * 2 },
});
