import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, Image, Keyboard, PanResponder, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAppTheme } from '../../bridge/messages/theme';
import { activeMeeting, showMeeting } from './registry';
import { subscribeMeetingChange } from './runtime';
import type { MeetingSession } from './session';

/** 竖胶囊：麦克风在上、摄像头在下 */
const WIDTH = 40;
const HEIGHT = 76;
/** 离屏幕边缘的距离 */
const EDGE = 8;

/** 挂在根布局 Stack 后面；缩小/邀请时让 WebView 继续接收触摸。 */
export default function MeetingOverlay() {
  const session = useSyncExternalStore(subscribeMeetingChange, activeMeeting, () => null);
  return session ? <MeetingBubble key={session.serviceId} session={session} /> : null;
}

function MeetingBubble({ session }: { session: MeetingSession }) {
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { themeName } = useAppTheme();
  const [initial] = useState(() => {
    const saved = session.page.state.get('meeting.miniPosition') as { x: number; y: number } | undefined;
    return saved ?? { x: width - WIDTH - EDGE, y: insets.top + 80 };
  });
  // 位置走原生驱动的位移：拖动时跟手，松手弹到贴边
  const [offset] = useState(() => new Animated.ValueXY(initial));
  const current = useRef(initial);
  const origin = useRef(initial);
  const maxX = Math.max(EDGE, width - WIDTH - EDGE);
  const minY = insets.top + EDGE;
  const maxY = Math.max(minY, height - HEIGHT - insets.bottom - EDGE);

  const panResponder = useMemo(() => {
    const clamp = (x: number, y: number) => ({ x: Math.max(EDGE, Math.min(maxX, x)), y: Math.max(minY, Math.min(maxY, y)) });
    const move = (x: number, y: number) => {
      current.current = clamp(x, y);
      offset.setValue(current.current);
    };
    // 甩一下按甩的方向贴边，否则贴近的一边
    const snap = (_event: unknown, gesture: { vx: number }) => {
      const left = Math.abs(gesture.vx) > 0.5 ? gesture.vx < 0 : current.current.x < maxX / 2;
      current.current = { x: left ? EDGE : maxX, y: current.current.y };
      session.page.state.set('meeting.miniPosition', current.current);
      Animated.spring(offset, { toValue: current.current, velocity: { x: gesture.vx, y: 0 }, friction: 7, tension: 70, useNativeDriver: true }).start();
    };
    // PanResponder 仅保存事件函数，手势发生前不会读取 ref。
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_event, gesture) => Math.abs(gesture.dx) > 6 || Math.abs(gesture.dy) > 6,
      onPanResponderGrant: () => {
        offset.stopAnimation();
        origin.current = current.current;
      },
      onPanResponderMove: (_event, gesture) => move(origin.current.x + gesture.dx, origin.current.y + gesture.dy),
      onPanResponderRelease: snap,
      onPanResponderTerminate: snap,
    });
  }, [maxX, minY, maxY, offset, session]);

  // 旋转屏幕等尺寸变化：收回屏幕内，贴着原来那一边
  useEffect(() => {
    const x = current.current.x <= EDGE ? EDGE : maxX;
    current.current = { x, y: Math.max(minY, Math.min(maxY, current.current.y)) };
    offset.setValue(current.current);
  }, [maxX, minY, maxY, offset]);

  if (!snapshot.minimized || snapshot.phase === 'ended') return null;
  return (
    <View pointerEvents="box-none" style={styles.host}>
      <Animated.View {...panResponder.panHandlers} style={[styles.bubble, themeName === 'dark' && styles.darkBubble, { transform: offset.getTranslateTransform() }]}>
        <Pressable
          accessibilityRole="button" accessibilityLabel={session.strings.restore}
          onPress={() => { Keyboard.dismiss(); showMeeting(session); }} style={styles.button}
        >
          <Image source={snapshot.audio ? require('../../../assets/meeting/meeting_white_audio_on.png') : require('../../../assets/meeting/meeting_white_audio_off.png')} style={styles.icon} resizeMode="contain" accessible={false} />
          <Image source={snapshot.video ? require('../../../assets/meeting/meeting_white_video_on.png') : require('../../../assets/meeting/meeting_white_video_off.png')} style={styles.icon} resizeMode="contain" accessible={false} />
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { ...StyleSheet.absoluteFill, zIndex: 100, elevation: 100 },
  bubble: { position: 'absolute', left: 0, top: 0, width: WIDTH, height: HEIGHT, borderRadius: WIDTH / 2, backgroundColor: '#A1A1A1', overflow: 'hidden', elevation: 12 },
  darkBubble: { backgroundColor: '#404040' },
  button: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  icon: { width: 20, height: 20 },
});
