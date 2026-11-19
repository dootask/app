import { Search, X } from 'lucide-react-native';
import { useRef, type ComponentRef } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type TextInput, type TextInputProps, type ViewStyle } from 'react-native';

import { Icon } from './Icon';
import { LineInput } from './LineInput';
import { inputTypography, radius, spacing, type Colors } from './tokens';

/**
 * 搜索框：浅底圆角，左侧放大镜（点按聚焦），有内容时右侧圆形 ✕ 清空并留在框里
 * style 给外框（外边距、在行里的伸缩、页面顶部搜索条改胶囊等），其余属性同 TextInput
 */
export function SearchField({ value, onChangeText, colors, style, ...props }: Omit<TextInputProps, 'style' | 'value' | 'onChangeText'> & {
  value: string; onChangeText: (text: string) => void; colors: Colors; style?: StyleProp<ViewStyle>;
}) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  return (
    <View style={[styles.box, { backgroundColor: colors.fill }, style]}>
      <Pressable onPress={() => input.current?.focus()} hitSlop={8}>
        <Icon icon={Search} color={colors.text3} size={16} />
      </Pressable>
      <LineInput
        ref={input}
        value={value}
        onChangeText={onChangeText}
        placeholderTextColor={colors.text4}
        selectionColor={colors.primary}
        returnKeyType="search"
        {...props}
        style={[inputTypography.body, styles.input, { color: colors.text }]}
      />
      {!!value && (
        <Pressable
          onPress={() => {
            onChangeText('');
            input.current?.focus();
          }}
          hitSlop={10}
          style={[styles.clear, { backgroundColor: colors.text4 }]}
        >
          <Icon icon={X} color={colors.surface} size={12} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 36, paddingHorizontal: spacing.md, borderRadius: radius.block },
  input: { flex: 1, paddingVertical: 0 },
  clear: { width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
});
