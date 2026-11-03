import { router } from 'expo-router';
import { CirclePlus, Image as ImageIcon, Camera, File as FileIcon, MapPin } from 'lucide-react-native';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Dimensions, PixelRatio, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { runOnJS, runOnUI, type AnimatedRef } from 'react-native-reanimated';

import { ChatView, useChat, type ChatController, type ChatViewHandle, type MessageRenderInfo, type ScrollToBottomInfo } from '../../../packages/chat-ui/src';
import {
  BubbleFrame, ChatHeader, Composer, COMPOSER_ROW_HEIGHT, createChatStyles, DayLabel, formatTime, IconButton, LoadingSpinner, ScrollToBottom, type ChatStyles,
} from '../../features/dialog/parts';
import { Icon } from '../../ui/Icon';
import { colorsFor, radius, size, spacing, typography, type Colors, type ThemeName } from '../../ui/tokens';
import { ME, makeHistory, makeIncoming, type LabChatMessage, type LabMessage } from './fakeData';
import { ProbeContext, useProbe, useProbeRef, writeProbeFile, type ProbeResult } from './probe';
import { scenarios, type LabApi, type Scenario } from './scenarios';

/**
 * chat-lab：用假数据跑会话列表的稳定性场景（开发用）。
 * adb shell am start -a android.intent.action.VIEW -d "dootask://chat-lab?s=keyboard&run=1&theme=dark"
 */

const PAGE = 40;
const LOAD_DELAY = 1500;
// 步骤标记色：高饱和、两两差异大，录像压缩后仍可分辨
const MARKER_COLORS = ['#FF0000', '#00C000', '#0000FF', '#FFC000', '#FF00FF', '#00C0C0'];
const MARKER_WIDTH = 24;
const MARKER_HEIGHT = 4;

interface Window {
  all: LabChatMessage[];
  start: number;
  end: number;
}

export function LabScreen({ scenarioKey, autoRun, themeName }: { scenarioKey: string; autoRun: boolean; themeName: ThemeName }) {
  const scenario: Scenario = scenarios[scenarioKey] ?? scenarios['first-long'];
  const colors = colorsFor(themeName);
  const chatRef = useRef<ChatViewHandle>(null);
  const controllerRef = useRef<ChatController | null>(null);

  const [win, setWin] = useState<Window>(() => ({ all: makeHistory(scenario.total, Date.now()), start: 0, end: scenario.initial }));
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [loadingNewer, setLoadingNewer] = useState(false);
  const messages = useMemo(() => win.all.slice(win.start, win.end), [win]);
  const winRef = useRef(win);
  useLayoutEffect(() => {
    winRef.current = win;
  }, [win]);
  const messagesRef = useRef(messages);
  useLayoutEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // 首屏录制：跟踪 id 须在第一次渲染前就绪
  const probe = useProbe(scenarioKey, scenario.mount ? { newest: messages[0]?.id, anchor: scenario.mount.anchor } : {});
  const [results, setResults] = useState<ProbeResult[]>([]);
  const [status, setStatus] = useState('');
  // 步骤标记：头部底边一条色块，每步换色，录像分析据此切分步骤
  const [stepIndex, setStepIndex] = useState(0);
  // 换色后等它真正提交到原生层再动作：设备卡顿时 React 提交可能晚于固定等待，
  // 而键盘、面板动画直接在 UI 线程起跑，会先于标记色上屏，位移被记到上一步
  const markerCommitted = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    markerCommitted.current?.();
    markerCommitted.current = null;
  }, [stepIndex]);
  const showMarker = useCallback((index: number) => new Promise<void>((resolve) => {
    // 提交后再绕 UI 线程一圈，确保排在它前面的挂载已经执行
    markerCommitted.current = () => runOnUI(() => {
      'worklet';
      runOnJS(resolve)();
    })();
    setStepIndex(index);
  }), []);
  const headerHeight = useRef(0);

  // 窗口整体替换（跳转、回到最新）时作废还在路上的分页请求，否则旧结果会落到新窗口上
  const generation = useRef(0);
  const replaceWindow = useCallback((next: (w: Window) => Window) => {
    generation.current += 1;
    setLoadingEarlier(false);
    setLoadingNewer(false);
    setWin(next);
  }, []);

  const onLoadEarlier = useCallback(() => {
    const gen = generation.current;
    setLoadingEarlier(true);
    setTimeout(() => {
      if (gen !== generation.current) return;
      setWin((w) => ({ ...w, end: Math.min(w.all.length, w.end + 30) }));
      setLoadingEarlier(false);
    }, LOAD_DELAY);
  }, []);

  const onLoadNewer = useCallback(() => {
    const gen = generation.current;
    setLoadingNewer(true);
    setTimeout(() => {
      if (gen !== generation.current) return;
      setWin((w) => ({ ...w, start: Math.max(0, w.start - 30) }));
      setLoadingNewer(false);
    }, LOAD_DELAY);
  }, []);

  // 回到最新：换成最新一页，提交后 resolve，库再滚到底
  const latestResolver = useRef<(() => void) | null>(null);
  useEffect(() => {
    latestResolver.current?.();
    latestResolver.current = null;
  }, [win]);
  const onJumpToLatest = useCallback(() => new Promise<void>((resolve) => {
    latestResolver.current = resolve;
    replaceWindow((w) => ({ ...w, start: 0, end: PAGE }));
  }), [replaceWindow]);

  const api = useMemo<LabApi>(() => ({
    get chat() {
      return chatRef.current!;
    },
    get controller() {
      return controllerRef.current!;
    },
    messages: () => messagesRef.current,
    push: (text, opts) => {
      const msg = makeIncoming(text, opts?.own ? ME : undefined);
      setWin((w) => (w.start === 0
        ? { all: [msg, ...w.all], start: 0, end: w.end + 1 }
        : { all: [msg, ...w.all], start: w.start + 1, end: w.end + 1 }));
      return msg;
    },
    stream: (id, text, ms) => {
      const steps = Math.ceil(ms / 50);
      for (let i = 1; i <= steps; i++) {
        setTimeout(() => {
          const part = text.slice(0, Math.ceil((text.length * i) / steps));
          setWin((w) => ({ ...w, all: w.all.map((m) => (m.id === id ? { ...m, data: { ...m.data, text: part } } : m)) }));
        }, i * 50);
      }
    },
    jumpTo: (id) => {
      const { all, start, end } = winRef.current;
      const index = all.findIndex((m) => m.id === id);
      if (index >= 0 && (index < start || index >= end)) {
        replaceWindow((w) => ({ ...w, start: Math.max(0, index - 20), end: Math.min(w.all.length, index + 20) }));
      }
      chatRef.current?.scrollToMessage(id);
    },
  }), [replaceWindow]);

  const run = useCallback(async () => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const done: ProbeResult[] = [];
    if (scenario.mount) {
      await wait(scenario.mount.duration);
      done.push(await probe.stop('mount', scenario.mount.expect));
    }
    await wait(300);
    // 底部基准以最新一条为准：先确保它被跟踪
    probe.setIds((ids) => ({ ...ids, newest: messagesRef.current[0]?.id }));
    // 设备卡顿时跟踪 ref 可能还没挂上，量到为止（最多约 2 秒）
    for (let tries = 0; tries < 20; tries++) {
      await wait(100);
      if ((await probe.captureBaseline()) != null) break;
    }
    for (const [i, step] of scenario.steps.entries()) {
      setStatus(step.name);
      // 先换标记色并等它上屏再动作，录像里该步骤的第一帧变化才会落在新标记下
      if (step.track) probe.setIds(step.track(api));
      await showMarker(i + 1);
      // 再留出至少一帧录屏的余量；跟踪 ref 换行在设备卡顿时更慢（曾量到旧行）
      await wait(step.track ? 300 : 100);
      // 外部脚本据此掐时机（如 keyboard/swipe 由 adb 注入手势）
      console.log(`[chat-probe] step ${scenarioKey}/${step.name} start`);
      if (step.expect) probe.start();
      step.run?.(api);
      await wait(step.duration);
      if (step.expect) done.push(await probe.stop(step.name, step.expect));
    }
    setStepIndex(scenario.steps.length + 1);
    const density = PixelRatio.get();
    const header = headerHeight.current;
    writeProbeFile(`${scenarioKey}-manifest.json`, {
      scenario: scenarioKey,
      density,
      // 标记与采样带坐标按这个物理宽度给出；录屏缩小分辨率时分析脚本据此换算
      screenWidth: Math.round(Dimensions.get('screen').width * density),
      markerColors: MARKER_COLORS,
      // 像素坐标：标记色块中心、列表内容采样带
      marker: { x: Math.round(MARKER_WIDTH / 2 * density), y: Math.round((header - MARKER_HEIGHT / 2) * density) },
      band: [Math.round((header + 60) * density), Math.round((header + 360) * density)],
      steps: [
        { name: 'mount', index: 0, video: scenario.mount?.video },
        ...scenario.steps.map((step, i) => ({ name: step.name, index: i + 1, video: step.video })),
      ],
    });
    setResults(done);
    setStatus('完成');
    console.log(`[chat-probe] ${scenarioKey} ${done.every((r) => r.pass) ? 'ALL PASS' : 'HAS FAIL'}`);
  }, [scenario, scenarioKey, probe, api, showMarker]);

  useLayoutEffect(() => {
    if (scenario.mount) probe.start();
    // 只在挂载时开始
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!autoRun) return;
    const timer = setTimeout(run, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const styles = useMemo(() => createChatStyles(colors), [colors]);
  const labStyles = useMemo(() => createLabStyles(colors), [colors]);
  const renderMessage = useCallback(
    (info: MessageRenderInfo<LabMessage>) => (
      <Bubble info={info} colors={colors} styles={styles} labStyles={labStyles} imageDelay={scenario.imageDelay} onQuote={api.jumpTo} />
    ),
    [colors, styles, labStyles, scenario.imageDelay, api],
  );
  const renderDay = useCallback((createdAt: number) => <DayLabel createdAt={createdAt} styles={styles} />, [styles]);
  const renderScrollToBottom = useCallback((info: ScrollToBottomInfo) => <ScrollToBottom info={info} colors={colors} styles={styles} />, [colors, styles]);
  const [text, setText] = useState('');

  const header = (
    <View onLayout={(e) => { headerHeight.current = e.nativeEvent.layout.height; }}>
      <ChatHeader
        title={scenario.title}
        colors={colors}
        styles={styles}
        onBack={() => router.back()}
        right={(
          <Pressable style={labStyles.run} hitSlop={8} onPress={run}>
            <Text style={labStyles.runText}>{status || '运行'}</Text>
          </Pressable>
        )}
      >
        {results.length > 0 && (
          <Text style={labStyles.results}>
            {results.map((r) => `${r.pass ? '✓' : '✗'} ${r.step}`).join('  ')}
          </Text>
        )}
        <View style={[labStyles.marker, { backgroundColor: MARKER_COLORS[stepIndex % MARKER_COLORS.length] }]} />
      </ChatHeader>
    </View>
  );

  return (
    <ProbeContext.Provider value={probe.context}>
      <View style={styles.root}>
        <ChatView
          ref={chatRef}
          messages={messages}
          currentUserId={ME}
          renderMessage={renderMessage}
          renderDay={renderDay}
          header={header}
          bottomColor={colors.surface}
          keyboardDragOffset={COMPOSER_ROW_HEIGHT}
          composer={(
            <ProbeBox probeRef={probe.composerRef}>
              <CaptureController controllerRef={controllerRef} />
              <Composer
                text={text}
                onChangeText={setText}
                onSend={() => {
                  api.push(text.trim(), { own: true });
                  setText('');
                }}
                trailing={<PlusButton colors={colors} />}
                colors={colors}
                styles={styles}
              />
            </ProbeBox>
          )}
          panels={{ emoji: <View style={styles.panel} />, plus: <PlusPanel colors={colors} labStyles={labStyles} /> }}
          renderScrollToBottom={renderScrollToBottom}
          highlightColor={colors.rowHighlight}
          loadingIndicator={<LoadingSpinner colors={colors} styles={styles} />}
          hasEarlier={win.end < win.all.length}
          loadingEarlier={loadingEarlier}
          onLoadEarlier={onLoadEarlier}
          hasNewer={win.start > 0}
          loadingNewer={loadingNewer}
          onLoadNewer={onLoadNewer}
          onJumpToLatest={onJumpToLatest}
        />
      </View>
    </ProbeContext.Provider>
  );
}

type LabStyles = ReturnType<typeof createLabStyles>;

const Bubble = memo(function Bubble({ info, colors, styles, labStyles, imageDelay, onQuote }: {
  info: MessageRenderInfo<LabMessage>; colors: Colors; styles: ChatStyles; labStyles: LabStyles; imageDelay?: number; onQuote: (id: string) => void;
}) {
  const { message, isOwn } = info;
  const probeRef = useProbeRef(message.id);
  const { text, image, quoteId } = message.data;

  return (
    // 用普通 View 接探针 ref：Animated.View 只在挂载时转发 ref，跟踪对象中途切换时收不到
    <View ref={probeRef} collapsable={false}>
      <BubbleFrame info={info} colors={colors} styles={styles}>
        {quoteId && (
          <Pressable onPress={() => onQuote(quoteId)} style={[labStyles.quote, { borderLeftColor: colors.primary }]}>
            <Text style={labStyles.quoteText} numberOfLines={1}>引用 {quoteId}</Text>
          </Pressable>
        )}
        {image && <LabImage image={image} delay={imageDelay} colors={colors} />}
        {text.length > 0 && <Text style={[styles.text, { color: isOwn ? colors.bubbleOutText : colors.bubbleInText }]}>{text}</Text>}
        <Text style={[styles.meta, { color: isOwn ? colors.bubbleOutMeta : colors.bubbleInMeta }]}>{formatTime(message.createdAt)}</Text>
      </BubbleFrame>
    </View>
  );
});

// 尺寸来自元数据：加载前后高度不变
function LabImage({ image, delay, colors }: { image: { width: number; height: number }; delay?: number; colors: Colors }) {
  const [loaded, setLoaded] = useState(!delay);
  useEffect(() => {
    if (!delay) return;
    const timer = setTimeout(() => setLoaded(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);
  const width = 200;
  const height = Math.round((width * image.height) / image.width);
  return (
    <View style={{ width, height, borderRadius: radius.image, marginBottom: spacing.xs, backgroundColor: loaded ? colors.primarySoft : colors.fill, alignItems: 'center', justifyContent: 'center' }}>
      {loaded && <Icon icon={ImageIcon} color={colors.primaryText} size={32} />}
    </View>
  );
}

/** 探针量输入栏位置：外包一层可测量的视图，位置与输入栏一致 */
function ProbeBox({ probeRef, children }: { probeRef: AnimatedRef; children: React.ReactNode }) {
  return <Animated.View ref={probeRef} collapsable={false}>{children}</Animated.View>;
}

/** 把输入栏所在上下文的控制接口交给场景脚本 */
function CaptureController({ controllerRef }: { controllerRef: React.RefObject<ChatController | null> }) {
  const controller = useChat();
  useLayoutEffect(() => {
    controllerRef.current = controller;
  }, [controller, controllerRef]);
  return null;
}

function PlusButton({ colors }: { colors: Colors }) {
  const controller = useChat();
  return <IconButton compact icon={CirclePlus} color={colors.text2} onPress={() => controller.togglePanel('plus')} />;
}

const PLUS_ITEMS = [
  { icon: ImageIcon, label: '相册' },
  { icon: Camera, label: '拍摄' },
  { icon: FileIcon, label: '文件' },
  { icon: MapPin, label: '位置' },
];

function PlusPanel({ colors, labStyles }: { colors: Colors; labStyles: LabStyles }) {
  return (
    <View style={labStyles.plusGrid}>
      {PLUS_ITEMS.map((item) => (
        <View key={item.label} style={labStyles.plusItem}>
          <View style={labStyles.plusIcon}><Icon icon={item.icon} color={colors.text} size={28} /></View>
          <Text style={labStyles.plusLabel}>{item.label}</Text>
        </View>
      ))}
    </View>
  );
}

function createLabStyles(c: Colors) {
  return StyleSheet.create({
    run: { minWidth: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
    runText: { ...typography.callout, color: c.primaryText },
    marker: { position: 'absolute', left: 0, bottom: 0, width: MARKER_WIDTH, height: MARKER_HEIGHT },
    results: { ...typography.caption, color: c.text2, paddingHorizontal: spacing.page, paddingBottom: spacing.sm },
    quote: { borderLeftWidth: 2, paddingLeft: spacing.sm, marginBottom: spacing.xs },
    quoteText: { ...typography.footnote, color: c.text2 },
    plusGrid: { flex: 1, backgroundColor: c.surface, flexDirection: 'row', flexWrap: 'wrap', padding: spacing.lg, alignContent: 'flex-start' },
    plusItem: { width: '25%', alignItems: 'center', marginBottom: spacing.lg },
    plusIcon: { width: 60, height: 60, borderRadius: radius.card, backgroundColor: c.fill, alignItems: 'center', justifyContent: 'center' },
    plusLabel: { ...typography.caption, color: c.text2, marginTop: spacing.sm },
  });
}
