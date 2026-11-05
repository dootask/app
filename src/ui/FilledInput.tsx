import { type ComponentRef, useRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import { inputTypography, radius, spacing, useColors } from './tokens';

/**
 * 灰底单行输入框（底部弹窗里的名称、主题等），值由外部控制
 * 占位文字自己画、和输入内容一样按外层居中：iOS 系统占位文字用一阵子后会偏下
 */
export function FilledInput({ style, placeholder, ...props }: Omit<TextInputProps, 'style' | 'placeholderTextColor'> & { style?: StyleProp<ViewStyle> }) {
  const colors = useColors();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  return (
    <Pressable onPress={() => input.current?.focus()} style={[styles.field, { backgroundColor: colors.fill }, style]}>
      {!props.value && placeholder ? (
        <View pointerEvents="none" style={styles.placeholder}>
          <Text style={[styles.text, { color: colors.text4 }]} numberOfLines={1}>{placeholder}</Text>
        </View>
      ) : null}
      <TextInput ref={input} accessibilityLabel={placeholder} {...props} style={[styles.text, styles.input, { color: colors.text }]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  field: { height: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.block },
  placeholder: { ...StyleSheet.absoluteFill, justifyContent: 'center', paddingHorizontal: spacing.md },
  text: inputTypography.body,
  input: { padding: 0 },
});
