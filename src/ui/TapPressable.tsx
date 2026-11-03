import { Pressable, type GestureResponderEvent, type PressableProps } from 'react-native';

/** 按下到抬起移动超过这个距离就不算点按 */
const TAP_SLOP = 8;

/** 同一时刻只有一个点按，记一个按下位置即可 */
let pressStart = { x: 0, y: 0 };

/** 按下时调用，记下位置 */
export function markPressIn(event: GestureResponderEvent) {
  pressStart = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
}

/**
 * 抬起的位置离按下不远才算点按
 * 列表里的点按只在滚动真正开始后才被系统取消，快速滑动时手指已抬起、点按照样触发；
 * 用 onPress 自带的抬起位置判断（快速点按时 onPressOut 会推迟到 onPress 之后，不能靠它）
 */
export function isTap(event: GestureResponderEvent) {
  return Math.hypot(event.nativeEvent.pageX - pressStart.x, event.nativeEvent.pageY - pressStart.y) <= TAP_SLOP;
}

/** 滚动列表里用的 Pressable：手指移动过（滑动列表）就不触发 onPress */
export function TapPressable({ onPressIn, onPress, ...props }: PressableProps) {
  return (
    <Pressable
      {...props}
      onPressIn={(event) => {
        markPressIn(event);
        onPressIn?.(event);
      }}
      onPress={onPress && ((event) => {
        if (isTap(event)) onPress(event);
      })}
    />
  );
}
