import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming, type SharedValue,
} from 'react-native-reanimated';

// 同网页（ai/MatrixLoader.vue）：3×3 圆点沿对角线依次亮起，循环扫过；减少动态效果时放慢
const DURATION = 1200;
const REDUCED_DURATION = 3000;
/** 相邻对角线错开的时长（占一圈的比例，同网页 0.15s / 1.2s） */
const STEP = 0.125;
const DIM = 0.15;
const LINES = [0, 1, 2];

/** 点阵加载：边长 size（与字号一致），点与点间隔 size 的 1/8 */
export function MatrixLoader({ size, color }: { size: number; color: string }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(0);
    progress.set(withRepeat(withTiming(1, { duration: reduced ? REDUCED_DURATION : DURATION, easing: Easing.linear }), -1));
    return () => cancelAnimation(progress);
  }, [progress, reduced]);
  const gap = size / 8;
  const dot = (size - gap * 2) / 3;
  return (
    <View style={{ width: size, height: size, gap }}>
      {LINES.map((row) => (
        <View key={row} style={[styles.row, { gap }]}>
          {LINES.map((col) => (
            <Dot key={col} delay={(row + col) * STEP} progress={progress} style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: color }} />
          ))}
        </View>
      ))}
    </View>
  );
}

function Dot({ delay, progress, style }: { delay: number; progress: SharedValue<number>; style: object }) {
  const animated = useAnimatedStyle(() => {
    // 关键帧同网页：0%、60% 以后暗，25% 最亮（ease-in-out）
    const phase = (progress.get() - delay + 1) % 1;
    let light = 0;
    if (phase < 0.25) light = phase / 0.25;
    else if (phase < 0.6) light = 1 - (phase - 0.25) / 0.35;
    light = light * light * (3 - 2 * light);
    return { opacity: DIM + (1 - DIM) * light };
  });
  return <Animated.View style={[style, animated]} />;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
});
