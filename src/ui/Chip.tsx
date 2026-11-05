import { Check } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from './Icon';
import { pressed, radius, spacing, typography, type Colors } from './tokens';

/** 胶囊选项（快捷选择一行排开）：选中时品牌色浅底加描边 */
export function Chip({ label, active, colors, onPress }: {
  label: string; active: boolean; colors: Colors; onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed: down }) => [
        styles.chip,
        { backgroundColor: active ? colors.primarySoft : colors.fill, borderColor: active ? colors.primary : 'transparent' },
        down && { opacity: pressed.iconOpacity },
      ]}
    >
      <Text style={[typography.subhead, { color: active ? colors.primaryText : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

/** 多选勾选圈（docs/native-ui-spec.md §5）：未选时描边圆圈，选中时品牌色实心加白勾 */
export function CheckMark({ checked, colors }: { checked: boolean; colors: Colors }) {
  return (
    <View style={[styles.check, checked ? { backgroundColor: colors.primary, borderColor: colors.primary } : { borderColor: colors.text4 }]}>
      {checked && <Icon icon={Check} color={colors.surface} size={14} />}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { height: 36, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
