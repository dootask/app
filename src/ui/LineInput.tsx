import { useState, type ComponentRef, type Ref } from 'react';
import { Platform, StyleSheet, Text, TextInput, View, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';

/** 搬到外层的排版属性：外层占输入框原来的位置，输入框和占位文字铺满外层 */
const OUTER_KEYS = [
  'flex', 'flexGrow', 'flexShrink', 'flexBasis', 'alignSelf',
  'width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
  'margin', 'marginHorizontal', 'marginVertical', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight', 'marginStart', 'marginEnd',
  'position', 'top', 'bottom', 'left', 'right', 'zIndex',
] as const;

/** 占位文字跟着输入框的内边距、边框宽度和字体走 */
const BOX_KEYS = [
  'padding', 'paddingHorizontal', 'paddingVertical', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight', 'paddingStart', 'paddingEnd',
  'borderWidth', 'borderTopWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderRightWidth',
] as const;
const FONT_KEYS = ['fontSize', 'fontWeight', 'fontFamily', 'fontStyle', 'letterSpacing', 'textAlign'] as const;

function pick<K extends string>(style: Record<string, unknown>, keys: readonly K[], into: Record<string, unknown> = {}) {
  for (const key of keys) {
    if (style[key] !== undefined) into[key] = style[key];
  }
  return into;
}

/**
 * 单行输入框（用法同 TextInput）：iOS 系统占位文字会偏下（中文更明显），
 * 还会用一阵子后偶尔整体下沉、重启 App 又好了。
 * iOS 上占位文字改由 Text 画在输入框上、按输入框居中（系统占位文字仍在，透明，只用来撑尺寸、给读屏），
 * Android 用系统占位文字
 */
export function LineInput({ ref, style, placeholder, placeholderTextColor, ...props }: TextInputProps & { ref?: Ref<ComponentRef<typeof TextInput>> }) {
  const [typed, setTyped] = useState(props.defaultValue ?? '');
  if (Platform.OS !== 'ios' || !placeholder) {
    return <TextInput ref={ref} style={style} placeholder={placeholder} placeholderTextColor={placeholderTextColor} {...props} />;
  }

  const flat = (StyleSheet.flatten(style) ?? {}) as Record<string, unknown>;
  const outer = pick(flat, OUTER_KEYS) as ViewStyle;
  const inner: Record<string, unknown> = { ...flat };
  for (const key of OUTER_KEYS) delete inner[key];
  const box = pick(flat, BOX_KEYS) as ViewStyle;
  const font = pick(flat, FONT_KEYS) as TextStyle;
  const empty = (props.value ?? typed) === '';

  return (
    <View style={outer}>
      <TextInput
        ref={ref}
        accessibilityLabel={placeholder}
        {...props}
        placeholder={placeholder}
        placeholderTextColor="transparent"
        onChangeText={(text) => {
          setTyped(text);
          props.onChangeText?.(text);
        }}
        style={[inner as TextStyle, styles.input]}
      />
      {empty && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.placeholder, box, styles.noBorderColor]}>
          <Text style={[font, { color: placeholderTextColor }]} numberOfLines={1}>{placeholder}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  input: { flexGrow: 1 },
  placeholder: { justifyContent: 'center' },
  noBorderColor: { borderColor: 'transparent' },
});
