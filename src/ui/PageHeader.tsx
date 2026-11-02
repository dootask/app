import { ChevronLeft } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from './Icon';
import { pressed, size, spacing, typography, type Colors } from './tokens';

/**
 * 普通原生页的导航栏（docs/native-ui-spec.md §3）：返回键、居中标题、右侧操作
 */
export function PageHeader({ title, right, colors, onBack }: {
  title: string; right?: ReactNode; colors: Colors; onBack: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [rightWidth, setRightWidth] = useState(0);
  // 两侧取同样宽，标题才居中
  const sideWidth = Math.max(size.touch, rightWidth);
  return (
    <View style={[styles.header, { paddingTop: insets.top, backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
      <View style={styles.bar}>
        <View style={[styles.side, { minWidth: sideWidth }]}>
          <Pressable style={styles.back} hitSlop={8} onPress={onBack}>
            {({ pressed: down }) => <View style={{ opacity: down ? pressed.iconOpacity : 1 }}><Icon icon={ChevronLeft} color={colors.text} /></View>}
          </Pressable>
        </View>
        <Text style={[typography.title2, styles.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
        <View style={[styles.side, styles.right, { minWidth: sideWidth }]}>
          <View style={styles.rightContent} onLayout={(event) => setRightWidth(event.nativeEvent.layout.width)}>{right}</View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { borderBottomWidth: StyleSheet.hairlineWidth },
  bar: { height: size.navBar, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs },
  side: { height: size.touch, flexDirection: 'row', alignItems: 'center' },
  right: { justifyContent: 'flex-end' },
  rightContent: { flexDirection: 'row', alignItems: 'center' },
  back: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center' },
});
