import * as Clipboard from 'expo-clipboard';
import { scanFromURLAsync } from 'expo-camera';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { PictureInPicture } from 'lucide-react-native';
import { VideoView, isPictureInPictureSupported, useVideoPlayer, type VideoPlayer } from 'expo-video';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../ui/Icon';
import { downloadToCache, saveToAlbum, shareFile } from '../dialog/fileActions';
import type { PictureRequest } from './requests';
import { mediaStrings } from './strings';
import { closeMediaRoute, useMediaActive, useMediaRoute } from './useMediaRoute';
import ZoomableImage from './ZoomableImage';
import { dismissProgress, dismissScale, shouldDismiss, type Size } from './zoom';

const RETURN_SPRING = { damping: 24, stiffness: 240, overshootClamping: true };
/** 视频倍速，点一下换下一档 */
const RATES = [1, 1.5, 2, 0.5];
// 画中画要在原生配置里声明（app.config.ts 的 expo-video supportsPictureInPicture），设备不支持时不出现入口
const PIP = isPictureInPictureSupported();
/** 超过该数量时圆点过密，改为“当前/总数”文字。 */
const MAX_DOTS = 9;

/** 下拉、单击等多个入口可能同时触发关闭，只执行一次。 */
function useCloseOnce() {
  const closed = useRef(false);
  return useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    closeMediaRoute();
  }, []);
}

function Indicator({ count, position, dismiss }: { count: number; position: number; dismiss: SharedValue<number> }) {
  const insets = useSafeAreaInsets();
  const style = useAnimatedStyle(() => ({ opacity: 1 - dismiss.get() }));
  if (count < 2) return null;
  return (
    <Animated.View pointerEvents="none" style={[styles.indicatorBar, { bottom: insets.bottom + 20 }, style]}>
      {count > MAX_DOTS
        ? <Text style={styles.counter} accessibilityLiveRegion="polite">{position + 1} / {count}</Text>
        : Array.from({ length: count }, (_item, index) => (
          <View key={index} style={[styles.dot, index === position && styles.dotActive]} />
        ))}
    </Animated.View>
  );
}

interface PictureItem { url: string; id?: number }

function PicturePreview({ request, dismiss, onClose }: { request: PictureRequest; dismiss: SharedValue<number>; onClose: () => void }) {
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [items, setItems] = useState<PictureItem[]>(() => request.paths.map((url, index) => ({ url, id: request.ids?.[index] })));
  const [position, setPosition] = useState(request.position);
  const [pagingEnabled, setPagingEnabled] = useState(true);
  const [menu, setMenu] = useState<PictureItem | null>(null);
  const onZoomChange = useCallback((zoomed: boolean) => setPagingEnabled(!zoomed), []);
  const strings = mediaStrings(request.language);
  const list = useRef<FlatList<PictureItem>>(null);
  const loading = useRef(false);
  const ended = useRef(!request.loadOlder);

  // 翻到最早一张时接着取更早的，插到前面后保持停在当前这张
  const loadOlder = useCallback(() => {
    if (loading.current || ended.current || !request.loadOlder) return;
    loading.current = true;
    request.loadOlder().then(({ paths, ids }) => {
      if (paths.length === 0) {
        ended.current = true;
        return;
      }
      setItems((current) => [...paths.map((url, index) => ({ url, id: ids[index] })), ...current]);
      setPosition((current) => current + paths.length);
    }).catch(() => {}).finally(() => {
      loading.current = false;
    });
  }, [request]);

  useEffect(() => {
    if (position === 0) loadOlder();
  }, [position, loadOlder]);

  useEffect(() => {
    if (viewport.width > 0) list.current?.scrollToOffset({ offset: viewport.width * position, animated: false });
    // 只在前面插入了图（items 变长）时校正位置，翻页时由列表自己滚
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);

  return (
    <View style={styles.content} onLayout={(event) => {
      const { width, height } = event.nativeEvent.layout;
      setViewport((previous) => previous.width === width && previous.height === height ? previous : { width, height });
      setPagingEnabled(true);
    }}>
      {viewport.width > 0 && viewport.height > 0 && (
        <FlatList
          ref={list}
          // 旋转时重建布局，初始索引取当前图，避免沿用旧页面宽度的偏移量。
          key={`${viewport.width}:${viewport.height}`}
          data={items} horizontal pagingEnabled scrollEnabled={pagingEnabled}
          initialScrollIndex={position} initialNumToRender={1} maxToRenderPerBatch={2} windowSize={3}
          showsHorizontalScrollIndicator={false} bounces={false} removeClippedSubviews={false}
          keyExtractor={(item, index) => `${index}:${item.url}`}
          getItemLayout={(_data, index) => ({ length: viewport.width, offset: viewport.width * index, index })}
          onMomentumScrollEnd={(event) => {
            const index = Math.max(0, Math.min(items.length - 1, Math.round(event.nativeEvent.contentOffset.x / viewport.width)));
            setPosition(index);
            setPagingEnabled(true);
          }}
          renderItem={({ item, index }) => (
            <ZoomableImage
              uri={item.url} viewport={viewport} active={position === index} dismiss={dismiss}
              onZoomChange={onZoomChange} onClose={onClose} onLongPress={() => setMenu(item)} strings={strings}
            />
          )}
        />
      )}
      <Indicator count={items.length} position={position} dismiss={dismiss} />
      {menu && (
        <PictureMenu
          item={menu}
          strings={strings}
          onForward={request.onForward}
          onDismiss={() => setMenu(null)}
          onClose={onClose}
        />
      )}
    </View>
  );
}

/**
 * 长按图片的操作：保存、分享、转发（有所属消息时），图里识别出二维码时再多一项
 * 预览页固定深色，菜单也用深色，不跟随主题
 */
function PictureMenu({ item, strings, onForward, onDismiss, onClose }: {
  item: PictureItem; strings: ReturnType<typeof mediaStrings>; onForward?: (id: number) => void; onDismiss: () => void; onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    downloadToCache('preview', item.url)
      .then((file) => scanFromURLAsync(file.uri))
      .then((results) => !stale && results[0]?.data && setCode(results[0].data))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [item.url]);

  const run = (task: () => void) => () => {
    onDismiss();
    task();
  };
  const rows: { label: string; onPress: () => void }[] = [
    {
      label: strings.save,
      onPress: run(() => saveToAlbum('preview', item.url).then(() => showToast({ message: strings.saved, type: 'success' })).catch(() => showToast({ message: strings.saveFailed, type: 'error' }))),
    },
    { label: strings.share, onPress: run(() => shareFile('preview', item.url).catch(() => {})) },
  ];
  if (onForward && item.id !== undefined) {
    const id = item.id;
    rows.push({ label: strings.forward, onPress: run(() => {
      onClose();
      onForward(id);
    }) });
  }
  if (code) {
    rows.push({ label: strings.scan, onPress: run(() => {
      if (/^(https?|dootask):\/\//i.test(code)) {
        onClose();
        Linking.openURL(code).catch(() => {});
      } else {
        Clipboard.setStringAsync(code).then(() => showToast({ message: strings.copied, type: 'success' })).catch(() => {});
      }
    }) });
  }

  return (
    <Pressable style={styles.menuBackdrop} onPress={onDismiss}>
      <View style={[styles.menu, { paddingBottom: insets.bottom + 8 }]}>
        {rows.map((row) => (
          <Pressable key={row.label} onPress={row.onPress} style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}>
            <Text style={styles.menuText}>{row.label}</Text>
          </Pressable>
        ))}
        <View style={styles.menuGap} />
        <Pressable onPress={onDismiss} style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}>
          <Text style={styles.menuText}>{strings.cancel}</Text>
        </Pressable>
      </View>
    </Pressable>
  );
}

/** 播放器是原生对象，倍速只能直接赋值 */
function applyRate(player: VideoPlayer, rate: number) {
  player.playbackRate = rate;
}

function VideoPreview({ path, language, dismiss, onClose }: { path: string; language: string; dismiss: SharedValue<number>; onClose: () => void }) {
  const active = useMediaActive();
  // 画中画时页面不在前台，视频照常播放
  const [pip, setPip] = useState(false);
  const running = active || pip;
  // 打开即播放；切走时记下是否在播，回来再续上
  const resume = useRef(true);
  const shown = useRef(false);
  const insets = useSafeAreaInsets();
  const view = useRef<VideoView>(null);
  const player = useVideoPlayer(path, (instance) => {
    instance.loop = false;
    instance.staysActiveInBackground = false;
  });
  const [status, setStatus] = useState(player.status);
  const [playing, setPlaying] = useState(player.playing);
  const [rate, setRate] = useState(1);
  const strings = mediaStrings(language);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);

  useEffect(() => {
    const subscriptions = [
      player.addListener('statusChange', (event) => setStatus(event.status)),
      player.addListener('playingChange', (event) => setPlaying(event.isPlaying)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, [player]);

  // 进后台与进画中画的先后不定：先进后台被暂停的，进画中画后按记下的状态续上。
  // 小窗收起而页面不在前台：展开回页面的前台状态随后就到，关掉小窗则一直留在后台。先暂停，
  // 很快回到前台的算展开、接着播，否则算不看了（后台不跑 JS 定时器，只能回来时按时间判断）
  const pipClosed = useRef(false);
  const pipEnd = useRef<{ at: number; playing: boolean } | null>(null);
  useEffect(() => {
    const closed = pipClosed.current;
    pipClosed.current = false;
    if (running) {
      const end = pipEnd.current;
      pipEnd.current = null;
      if (end) resume.current = end.playing && Date.now() - end.at < 1000;
      shown.current = true;
      if (resume.current) player.play();
      return;
    }
    if (!shown.current) return;
    if (closed) pipEnd.current = { at: Date.now(), playing: player.playing };
    resume.current = player.playing;
    player.pause();
  }, [running, player]);

  // 只响应向下拖动，横向留给进度条，点击留给原生播放控件。
  const pan = usePanGesture({
    maxPointers: 1,
    activeOffsetY: 12,
    failOffsetY: -12,
    failOffsetX: [-20, 20],
    onUpdate: (event) => {
      'worklet';
      dragX.set(event.translationX);
      dragY.set(Math.max(0, event.translationY));
      dismiss.set(dismissProgress(event.translationY));
    },
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled && shouldDismiss(event.translationY, event.velocityY)) {
        runOnJS(onClose)();
        return;
      }
      dragX.set(withSpring(0, RETURN_SPRING));
      dragY.set(withSpring(0, RETURN_SPRING));
      dismiss.set(withSpring(0, RETURN_SPRING));
    },
  });
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.get() }, { translateY: dragY.get() }, { scale: dismissScale(dismiss.get()) }],
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View collapsable={false} style={[styles.content, { paddingTop: insets.top, paddingBottom: insets.bottom }, animatedStyle]}>
        <VideoView
          player={player} style={styles.content} nativeControls contentFit="contain"
          ref={view} fullscreenOptions={{ enable: false }}
          allowsPictureInPicture={PIP} startsPictureInPictureAutomatically={PIP && playing}
          onPictureInPictureStart={() => setPip(true)}
          onPictureInPictureStop={() => {
            // 页面已在前台的是展开回来，不必再按时间判断
            pipClosed.current = AppState.currentState !== 'active';
            setPip(false);
          }}
        />
        {PIP && (
          <Pressable
            hitSlop={8}
            accessibilityLabel={strings.pictureInPicture}
            onPress={() => view.current?.startPictureInPicture().catch(() => undefined)}
            style={[styles.pip, { top: insets.top + 12 }]}
          >
            <Icon icon={PictureInPicture} size={18} color="#fff" />
          </Pressable>
        )}
        <Pressable
          hitSlop={8}
          onPress={() => {
            const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
            applyRate(player, next);
            setRate(next);
          }}
          style={[styles.rate, { top: insets.top + 12 }]}
        >
          <Text style={styles.rateText}>{`${rate}x`}</Text>
        </Pressable>
        {status === 'loading' && <ActivityIndicator pointerEvents="none" style={styles.loading} color="#fff" />}
        {status === 'error' && <View pointerEvents="none" style={styles.error}><Text style={styles.text}>{strings.videoFailed}</Text></View>}
      </Animated.View>
    </GestureDetector>
  );
}

export default function PreviewScreen() {
  const handle = useMediaRoute();
  const request = handle?.request;
  const strings = mediaStrings(request && 'language' in request ? request.language : '');
  const onClose = useCloseOnce();
  const dismiss = useSharedValue(0);
  // 页面以透明模态呈现，下拉时背景变透明，露出下层页面。
  const backdropStyle = useAnimatedStyle(() => ({ opacity: 1 - dismiss.get() }));

  return (
    <GestureHandlerRootView style={styles.root} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <StatusBar style="light" />
      <Animated.View pointerEvents="none" style={[styles.backdrop, backdropStyle]} />
      {request?.kind === 'pictures' ? <PicturePreview request={request} dismiss={dismiss} onClose={onClose} />
        : request?.kind === 'video' ? <VideoPreview path={request.path} language={request.language} dismiss={dismiss} onClose={onClose} />
          : <View style={styles.error}>
            <Text style={styles.text}>{strings.expired}</Text>
            <Pressable accessibilityRole="button" onPress={onClose}><Text style={styles.button}>{strings.close}</Text></Pressable>
          </View>}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: '#000' },
  button: { color: '#fff', fontSize: 16, paddingVertical: 12 },
  text: { color: '#fff', fontSize: 16 },
  content: { flex: 1 },
  loading: { position: 'absolute', alignSelf: 'center', top: '48%' },
  error: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 16 },
  indicatorBar: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255, 255, 255, 0.4)' },
  dotActive: { backgroundColor: '#fff' },
  counter: { color: '#fff', fontSize: 14 },
  rate: { position: 'absolute', right: 16, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  pip: { position: 'absolute', left: 16, padding: 6, borderRadius: 14, backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  rateText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  menuBackdrop: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 0, 0, 0.4)' },
  menu: { backgroundColor: '#1C1C1E', borderTopLeftRadius: 14, borderTopRightRadius: 14, paddingTop: 8 },
  menuRow: { minHeight: 52, alignItems: 'center', justifyContent: 'center' },
  menuRowPressed: { backgroundColor: 'rgba(255, 255, 255, 0.08)' },
  menuText: { color: '#fff', fontSize: 17 },
  menuGap: { height: 8, backgroundColor: '#000' },
});
