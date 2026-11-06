import { CircleX } from 'lucide-react-native';
import { type ComponentRef, type Ref, useImperativeHandle, useRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import { Icon } from './Icon';
import { inputTypography, pressed, radius, spacing, useColors } from './tokens';

/**
 * 灰底单行输入框（底部弹窗里的名称、主题等），值由外部控制
 * 占位文字自己画、和输入内容一样按外层居中：iOS 系统占位文字用一阵子后会偏下
 * clearable：有内容时右侧显示清除按钮
 */
export function FilledInput({ ref, style, placeholder, clearable, ...props }: Omit<TextInputProps, 'style' | 'placeholderTextColor'> & {
  ref?: Ref<ComponentRef<typeof TextInput>>;
  style?: StyleProp<ViewStyle>;
  clearable?: boolean;
}) {
  const colors = useColors();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  useImperativeHandle(ref, () => input.current as ComponentRef<typeof TextInput>, []);
  return (
    <Pressable onPress={() => input.current?.focus()} style={[styles.field, { backgroundColor: colors.fill }, style]}>
      {!props.value && placeholder ? (
        <View pointerEvents="none" style={styles.placeholder}>
          <Text style={[styles.text, { color: colors.text4 }]} numberOfLines={1}>{placeholder}</Text>
        </View>
      ) : null}
      <TextInput ref={input} accessibilityLabel={placeholder} {...props} style={[styles.text, styles.input, { color: colors.text }]} />
      {clearable && !!props.value && props.editable !== false && (
        <Pressable onPress={() => props.onChangeText?.('')} hitSlop={8} style={({ pressed: down }) => [styles.clear, down && { opacity: pressed.iconOpacity }]}>
          <Icon icon={CircleX} color={colors.text4} size={18} />
        </Pressable>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  field: { height: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, borderRadius: radius.block },
  placeholder: { ...StyleSheet.absoluteFill, justifyContent: 'center', paddingHorizontal: spacing.md },
  text: inputTypography.body,
  input: { flex: 1, padding: 0 },
  clear: { marginLeft: spacing.sm },
});
