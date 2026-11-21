import { ChevronLeft } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from './Icon';
import { pressed, size, spacing, typography, type Colors } from './tokens';

/**
 * 普通原生页的导航栏（docs/native-ui-spec.md §3）：返回键、居中标题、右侧操作
 * children 放在标题下方、同属导航栏（如分类页签），分割线在它们下面
 * titleHidden：标题先隐藏，变为 false 时淡入（如资料页的大名字滚到导航栏下面后）
 * subtitle：标题下面的一行小字（如新建任务的「项目 / 列表」，可点）
 * background：导航栏底色，默认 surface（应用页跟随应用设的底色）
 * height：导航栏高度，默认 size.navBar（应用页用 44，和网页应用标题栏、胶囊位置一致）
 * edge：返回箭头尖端、右侧内容离屏幕边的距离，两边对称（应用页用 16，和胶囊离右一致）；不传时按钮在导航栏内边距里居中
 * divider：底部分割线，默认有；内容顶部本身就是分组底色带或大块资料区的页面（会话信息、举报）和应用页（同网页应用标题栏）不画
 */
export function PageHeader({ title, titleHidden = false, subtitle, right, height = size.navBar, edge, divider = true, background, colors, onBack, children }: {
  title: string; titleHidden?: boolean; subtitle?: ReactNode; right?: ReactNode; height?: number; edge?: number; divider?: boolean; background?: string; colors: Colors; onBack: () => void; children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const titleOpacity = useSharedValue(titleHidden ? 0 : 1);
  useEffect(() => {
    titleOpacity.value = withTiming(titleHidden ? 0 : 1, { duration: TITLE_FADE });
  }, [titleHidden, titleOpacity]);
  const titleStyle = useAnimatedStyle(() => ({ opacity: titleOpacity.value }));
  const [rightWidth, setRightWidth] = useState(0);
  // 两侧取同样宽，标题才居中
  const sideWidth = Math.max(size.touch, rightWidth);
  return (
    <View style={[divider && styles.header, { paddingTop: insets.top, backgroundColor: background ?? colors.surface, borderBottomColor: colors.separator }]}>
      <View style={[styles.bar, { height }, edge !== undefined && styles.barEdge]}>
        <View style={[styles.side, { minWidth: sideWidth }]}>
          {/* 图标外层不拍平：按下时 opacity 变化会让图标换父节点，与键盘收起的动画同帧时 Android 会崩溃 */}
          <Pressable style={[styles.back, edge !== undefined && { alignItems: 'flex-start', paddingLeft: edge - CHEVRON_TIP }]} hitSlop={8} onPress={onBack}>
            {({ pressed: down }) => <View collapsable={false} style={{ opacity: down ? pressed.iconOpacity : 1 }}><Icon icon={ChevronLeft} color={colors.text} /></View>}
          </Pressable>
        </View>
        {subtitle
          ? (
            <View style={styles.titles}>
              <Animated.Text style={[typography.title2, styles.subtitled, { color: colors.text }, titleStyle]} numberOfLines={1}>{title}</Animated.Text>
              {subtitle}
            </View>
          )
          : <Animated.Text style={[typography.title2, styles.title, { color: colors.text }, titleStyle]} numberOfLines={1}>{title}</Animated.Text>}
        <View style={[styles.side, styles.right, { minWidth: sideWidth }]}>
          <View style={[styles.rightContent, edge !== undefined && { paddingRight: edge }]} onLayout={(event) => setRightWidth(event.nativeEvent.layout.width)}>{right}</View>
        </View>
      </View>
      {children}
    </View>
  );
}

const TITLE_FADE = 150;
/** ChevronLeft 的尖端在 24 宽图标里的横坐标（路径 m15 18-6-6 6-6） */
const CHEVRON_TIP = 9;

const styles = StyleSheet.create({
  header: { borderBottomWidth: StyleSheet.hairlineWidth },
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs },
  barEdge: { paddingHorizontal: 0 },
  side: { height: size.touch, flexDirection: 'row', alignItems: 'center' },
  right: { justifyContent: 'flex-end' },
  rightContent: { flexDirection: 'row', alignItems: 'center' },
  back: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center' },
  // 副标题可能撑满，与两侧按钮留出间隔
  titles: { flex: 1, alignItems: 'center', paddingHorizontal: spacing.sm },
  subtitled: { textAlign: 'center', fontSize: 16, lineHeight: 20 },
});
