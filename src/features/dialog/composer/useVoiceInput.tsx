import {
  getRecordingPermissionsAsync, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState,
  type AudioRecorder, type RecordingOptions,
} from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { Languages, Lock, X, type LucideIcon } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { measureInWindow } from '../../../../packages/chat-ui/src';
import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../../ui/tokens';
import { stopVoice } from '../message/voice';
import { INPUT_HEIGHT, INPUT_MARGIN_Y } from '../parts';
import { deleteRecord, type LocalRecord } from '../record';
import { TranslateSheet, type TranslateLanguages } from '../TranslateSheet';

export const VOICE_TEXTS = [
  '按住说话', '说话时间太短', '未开启麦克风权限', '松开发送', '松开取消', '松开转文字', '松开锁定', '再往上滑锁定', '已锁定', '点击发送', '取消', '锁定', '转文字',
  '转文字中', '转文字失败', '(*)秒后自动发送', '已转文字', '翻译', '翻译中', '不翻译结果', '关闭',
] as const;

/** 手指所在的去向：松手发送、取消、转文字，或锁定（松手后继续录） */
type Zone = 'send' | 'cancel' | 'convert' | 'lock';

interface Hold {
  /** 0 表示还在准备录音 */
  startedAt: number;
  timer?: ReturnType<typeof setTimeout>;
}

/** 与网页一致：最长 3 分钟，到时自动发送 */
const MAX_DURATION = 180_000;
const COUNTDOWN_FROM = 10_000;
/** 接口要求的最短时长 */
const MIN_DURATION = 600;
/** 短于这个时长是点了一下，提示要按住 */
const TAP_DURATION = 200;
/** 手指离按钮边缘多近就算滑到了按钮上 */
const TARGET_SLOP = 8;
/** 单声道低码率：说话够用，3 分钟约 1MB */
const RECORD_OPTIONS: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 22050,
  numberOfChannels: 1,
  bitRate: 48000,
  isMeteringEnabled: true,
};

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
type TargetZone = Exclude<Zone, 'send'>;

/** 手指（窗口坐标）所在的去向按钮，不在任何按钮上为发送 */
function zoneAt(rects: Partial<Record<TargetZone, Rect>>, x: number, y: number): Zone {
  for (const [zone, rect] of Object.entries(rects) as [TargetZone, Rect][]) {
    if (x >= rect.x - TARGET_SLOP && x <= rect.x + rect.width + TARGET_SLOP && y >= rect.y - TARGET_SLOP && y <= rect.y + rect.height + TARGET_SLOP) return zone;
  }
  return 'send';
}

/**
 * 按住说话：语音模式下顶替输入框的长条，松开发送；浮层里有取消、锁定、转文字三个按钮，
 * 手指滑到哪个按钮上就选中哪个（震一下），滑出按钮回到发送；都以松手时的位置为准。
 * 锁定后继续录：浮层里锁定位显示「已锁定」，取消、转文字不挪位、可点；长条改为点击发送
 * 转文字后结果交给 onConverted 填进输入框，浮层留一张「已转文字」卡片可选语言翻译（重新识别并翻译，替换刚填的文字）；
 * 填进去的文字被改动、发送后由调用方 dismissConverted 收起，录音这时才删
 * bar 放在输入框的位置，hud 放进输入栏上方的浮层（没有要显示的时为 null），sheet 是选翻译语言的面板
 */
export function useVoiceInput({ colors, onRecorded, convert, onConverted, loadLanguages }: {
  colors: Colors;
  onRecorded: (record: LocalRecord) => void;
  convert: (record: LocalRecord, translate?: string) => Promise<string>;
  /** replace 为真时替换上次填的文字；返回 false 表示没法再替换（如填进了全屏编辑），不显示翻译卡片 */
  onConverted: (text: string, replace: boolean) => boolean;
  loadLanguages: () => Promise<TranslateLanguages>;
}) {
  const recorder = useAudioRecorder(RECORD_OPTIONS);
  const [phase, setPhase] = useState<'idle' | 'recording' | 'converting'>('idle');
  const [zone, setZone] = useState<Zone>('send');
  const [locked, setLocked] = useState(false);
  const [startedAt, setStartedAt] = useState(0);
  const lockedRef = useRef(false);
  const holdRef = useRef<Hold | null>(null);
  const zoneRef = useRef<Zone>('send');
  // 去向按钮在窗口里的位置，按住时手指坐标与它比对
  const targetRects = useRef<Partial<Record<TargetZone, Rect>>>({});
  const onTargetLayout = useCallback((zone: TargetZone, rect: Rect) => {
    targetRects.current[zone] = rect;
  }, []);
  const latest = useRef({ onRecorded, convert, onConverted });
  useLayoutEffect(() => {
    latest.current = { onRecorded, convert, onConverted };
  });

  /** 转完文字留着的录音：translate 为当前译成的语言（空为原文），busy 为正在重新识别 */
  const [converted, setConverted] = useState<{ record: LocalRecord; translate: string; busy: boolean } | null>(null);
  const convertedRef = useRef<LocalRecord | null>(null);
  const [picking, setPicking] = useState(false);
  const dismissConverted = useCallback(() => {
    const record = convertedRef.current;
    if (!record) return;
    convertedRef.current = null;
    deleteRecord(record.uri);
    setConverted(null);
    setPicking(false);
  }, []);
  const translateTo = useCallback(async (language: string) => {
    const record = convertedRef.current;
    if (!record) return;
    setConverted({ record, translate: language, busy: true });
    try {
      const text = await latest.current.convert(record, language);
      // 等待中被收起或换了一段录音
      if (convertedRef.current !== record) return;
      if (latest.current.onConverted(text, true)) setConverted({ record, translate: language, busy: false });
      else dismissConverted();
    } catch (error) {
      if (convertedRef.current !== record) return;
      showToast({ message: (error as Error).message || t('转文字失败'), type: 'error' });
      setConverted((current) => current && { ...current, busy: false });
    }
  }, [dismissConverted]);

  // 停止录音后才能再次准备，否则原生报已准备
  const settling = useRef<Promise<unknown>>(Promise.resolve());
  const stopRecorder = useCallback(() => {
    const stopped = recorder.stop();
    settling.current = stopped.catch(() => {});
    return stopped;
  }, [recorder]);

  const finish = useCallback(async (action: Exclude<Zone, 'lock'>) => {
    const hold = holdRef.current;
    holdRef.current = null;
    lockedRef.current = false;
    setLocked(false);
    // 还没开始录就松手的情况由 press 收尾
    if (!hold?.startedAt) return;
    clearTimeout(hold.timer);
    const duration = Date.now() - hold.startedAt;
    const tooShort = duration < MIN_DURATION;
    setPhase(action === 'convert' && !tooShort ? 'converting' : 'idle');
    try {
      await stopRecorder();
    } catch {
      setPhase('idle');
      showToast({ message: t('发送失败'), type: 'error' });
      return;
    } finally {
      // 不恢复的话 iOS 之后的播放会走听筒
      setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    }
    const uri = recorder.uri;
    if (!uri) {
      setPhase('idle');
      return;
    }
    if (action === 'cancel' || tooShort) {
      deleteRecord(uri);
      if (action !== 'cancel') showToast({ message: t(duration < TAP_DURATION ? '按住说话' : '说话时间太短') });
      return;
    }
    const record = { uri, duration };
    if (action === 'send') {
      latest.current.onRecorded(record);
      return;
    }
    let keep = false;
    try {
      keep = latest.current.onConverted(await latest.current.convert(record), false);
    } catch (error) {
      showToast({ message: (error as Error).message || t('转文字失败'), type: 'error' });
    } finally {
      setPhase('idle');
    }
    if (keep) {
      convertedRef.current = record;
      setConverted({ record, translate: '', busy: false });
    } else {
      deleteRecord(uri);
    }
  }, [recorder, stopRecorder]);

  const press = useCallback(async () => {
    dismissConverted();
    const hold: Hold = { startedAt: 0 };
    holdRef.current = hold;
    zoneRef.current = 'send';
    targetRects.current = {};
    setZone('send');
    try {
      const permission = await getRecordingPermissionsAsync();
      if (!permission.granted) {
        // 授权弹窗打断了这次按住，授权后再按一次才开始录
        holdRef.current = null;
        const requested = await requestRecordingPermissionsAsync();
        if (!requested.granted) showToast({ message: t('未开启麦克风权限'), type: 'error' });
        return;
      }
      stopVoice();
      await settling.current;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (holdRef.current !== hold) {
        await stopRecorder();
        setAudioModeAsync({ allowsRecording: false }).catch(() => {});
        showToast({ message: t('按住说话') });
        return;
      }
      recorder.record();
      hold.startedAt = Date.now();
      setStartedAt(hold.startedAt);
      hold.timer = setTimeout(() => void finish('send'), MAX_DURATION);
      setPhase('recording');
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } catch {
      holdRef.current = null;
      showToast({ message: t('发送失败'), type: 'error' });
    }
  }, [recorder, stopRecorder, finish, dismissConverted]);

  const move = useCallback((x: number, y: number) => {
    const next = zoneAt(targetRects.current, x, y);
    if (next === zoneRef.current) return;
    zoneRef.current = next;
    setZone(next);
    // 滑到按钮上轻震一下；滑出不震（iOS 录音中默认不震，expo-audio 的补丁打开了）
    if (next !== 'send') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, []);

  // 离开页面时放弃还在录的语音、删掉转完文字留着的录音
  useEffect(() => () => {
    const hold = holdRef.current;
    holdRef.current = null;
    if (hold) clearTimeout(hold.timer);
    setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    if (convertedRef.current) deleteRecord(convertedRef.current.uri);
  }, []);

  const pan = usePanGesture({
    runOnJS: true,
    enabled: phase !== 'converting' && !locked,
    minDistance: 0,
    shouldCancelWhenOutside: false,
    maxPointers: 1,
    onBegin: () => void press(),
    onUpdate: (event) => move(event.absoluteX, event.absoluteY),
    onFinalize: (event) => {
      if (event.canceled) {
        void finish('cancel');
      } else if (zoneRef.current === 'lock' && holdRef.current?.startedAt) {
        // 松手锁定：继续录，之后在浮层里操作
        lockedRef.current = true;
        setLocked(true);
        zoneRef.current = 'send';
        setZone('send');
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      } else {
        void finish(zoneRef.current === 'lock' ? 'send' : zoneRef.current);
      }
    },
  });

  // 锁定后长条改为点击发送
  const bar = locked ? (
    <Pressable
      accessibilityRole="button"
      onPress={() => void finish('send')}
      style={({ pressed: down }) => [styles.bar, { backgroundColor: colors.primary }, down && { opacity: pressed.iconOpacity }]}
    >
      <Text style={[typography.callout, styles.barText, { color: '#FFFFFF' }]}>{t('点击发送')}</Text>
    </Pressable>
  ) : (
    <GestureDetector gesture={pan}>
      <View
        accessibilityRole="button"
        accessibilityLabel={t('按住说话')}
        style={[styles.bar, { backgroundColor: phase === 'idle' ? colors.fill : colors.fillPressed }]}
      >
        <Text style={[typography.callout, styles.barText, { color: colors.text }]}>{t(phase === 'recording' ? '松开发送' : '按住说话')}</Text>
      </View>
    </GestureDetector>
  );

  let hud = null;
  if (phase === 'idle' && converted) {
    hud = (
      <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(100)} style={[styles.card, styles.convertedCard, { backgroundColor: colors.surface }]}>
        <Text style={[typography.subhead, styles.convertedLabel, { color: colors.text2 }]} numberOfLines={1}>{t('已转文字')}</Text>
        <Pressable
          disabled={converted.busy}
          onPress={() => setPicking(true)}
          style={({ pressed: down }) => [
            styles.translate,
            { backgroundColor: converted.translate ? colors.primarySoft : colors.fill },
            down && { opacity: pressed.iconOpacity },
          ]}
        >
          {converted.busy
            ? <ActivityIndicator size="small" color={colors.primaryText} />
            : <Icon icon={Languages} color={converted.translate ? colors.primaryText : colors.text2} size={16} />}
          <Text style={[typography.footnote, { color: converted.translate ? colors.primaryText : colors.text2 }]}>
            {t(converted.busy ? '翻译中' : '翻译')}
          </Text>
        </Pressable>
        <Pressable onPress={dismissConverted} hitSlop={8} accessibilityLabel={t('关闭')} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
          <Icon icon={X} color={colors.text3} size={18} />
        </Pressable>
      </Animated.View>
    );
  } else if (phase !== 'idle') {
    hud = (
        <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(100)} style={[styles.card, { backgroundColor: colors.surface }]}>
          {phase === 'recording'
            ? <RecordingStatus recorder={recorder} startedAt={startedAt} zone={zone} locked={locked} colors={colors} onTargetLayout={onTargetLayout} onFinish={(action) => void finish(action)} />
            : (
              <>
                <ActivityIndicator size="small" color={colors.primaryText} />
                <Text style={[typography.callout, { color: colors.text }]}>{t('转文字中')}</Text>
              </>
            )}
        </Animated.View>
    );
  }

  const active = converted?.translate ?? '';
  const pickLanguages = useCallback(
    () => loadLanguages().then((data) => ({ languages: [{ value: '', label: t('不翻译结果') }, ...data.languages], active })),
    [loadLanguages, active],
  );
  const sheet = picking && converted ? (
    <TranslateSheet
      loadLanguages={pickLanguages}
      colors={colors}
      onPick={(language) => void translateTo(language)}
      onClose={() => setPicking(false)}
    />
  ) : null;

  return { bar, hud, sheet, dismissConverted };
}

/**
 * 录音中：随音量跳动的圆点、时长、提示；按住时下方三个去向（位置对应滑动方向），锁定后换成取消、已锁定（只是状态）、转文字，发送交给下方长条。
 * 独立成组件，高频刷新不牵动输入栏
 */
function RecordingStatus({ recorder, startedAt, zone, locked, colors, onTargetLayout, onFinish }: {
  recorder: AudioRecorder; startedAt: number; zone: Zone; locked: boolean; colors: Colors;
  onTargetLayout: (zone: TargetZone, rect: Rect) => void; onFinish: (action: Exclude<Zone, 'lock'>) => void;
}) {
  const { metering } = useAudioRecorderState(recorder, 100);
  const durationMillis = useElapsed(startedAt);
  // 分贝映射到 0–1，-50dB 以下算安静
  const level = Math.min(1, Math.max(0, ((metering ?? -50) + 50) / 50));
  const left = MAX_DURATION - durationMillis;
  let hint = locked ? '' : t('松开发送');
  if (zone === 'cancel') hint = t('松开取消');
  else if (zone === 'convert') hint = t('松开转文字');
  else if (zone === 'lock') hint = t('松开锁定');
  else if (left <= COUNTDOWN_FROM) hint = t('(*)秒后自动发送', Math.max(1, Math.ceil(left / 1000)));
  else if (!locked) hint = t('再往上滑锁定');
  let hintColor = colors.text3;
  if (zone === 'cancel') hintColor = colors.danger;
  else if (zone === 'convert' || zone === 'lock') hintColor = colors.primaryText;
  return (
    <View style={styles.status}>
      <View style={styles.statusRow}>
        <View style={[styles.dot, { backgroundColor: colors.danger, transform: [{ scale: 1 + level * 0.8 }] }]} />
        <Text style={[typography.callout, styles.time, { color: colors.text }]}>{formatElapsed(durationMillis)}</Text>
        <Text style={[typography.subhead, styles.hint, { color: hintColor }]} numberOfLines={1}>{hint}</Text>
      </View>
      <View style={styles.targets}>
        {locked ? (
          <>
            <Target icon={X} label={t('取消')} tone="danger" active colors={colors} onPress={() => onFinish('cancel')} />
            <Target icon={Lock} label={t('已锁定')} tone="primary" active colors={colors} />
            <Target icon={Languages} label={t('转文字')} tone="primary" active colors={colors} onPress={() => onFinish('convert')} />
          </>
        ) : (
          <>
            <Target icon={X} label={t('取消')} tone="danger" active={zone === 'cancel'} colors={colors} onMeasure={(rect) => onTargetLayout('cancel', rect)} />
            <Target icon={Lock} label={t('锁定')} tone="primary" active={zone === 'lock'} colors={colors} onMeasure={(rect) => onTargetLayout('lock', rect)} />
            <Target icon={Languages} label={t('转文字')} tone="primary" active={zone === 'convert'} colors={colors} onMeasure={(rect) => onTargetLayout('convert', rect)} />
          </>
        )}
      </View>
    </View>
  );
}

/** 从 startedAt 起经过的毫秒，逐帧刷新 */
function useElapsed(startedAt: number): number {
  const [elapsed, setElapsed] = useState(() => Date.now() - startedAt);
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      setElapsed(Date.now() - startedAt);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [startedAt]);
  return elapsed;
}

/** 分:秒.百分秒，如 0:03.45 */
function formatElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const centis = Math.floor((ms % 1000) / 10);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

/** 去向：按住时手指滑到哪个高亮哪个（onMeasure 报告它在窗口里的位置）；锁定后可点 */
function Target({ icon, label, tone, active, colors, onPress, onMeasure }: {
  icon: LucideIcon; label: string; tone: 'danger' | 'primary'; active: boolean; colors: Colors;
  onPress?: () => void; onMeasure?: (rect: Rect) => void;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  let background = colors.fill;
  let color = colors.text2;
  if (active && tone === 'danger') {
    background = colors.danger;
    color = '#FFFFFF';
  } else if (active) {
    background = colors.primarySoft;
    color = colors.primaryText;
  }
  return (
    <Pressable
      ref={ref}
      disabled={!onPress}
      onPress={onPress}
      onLayout={onMeasure && (() => ref.current && measureInWindow(ref.current).then(onMeasure))}
      accessibilityLabel={label}
      style={({ pressed: down }) => [styles.target, { backgroundColor: background }, down && { opacity: pressed.iconOpacity }]}
    >
      <Icon icon={icon} color={color} size={18} />
      <Text style={[typography.footnote, { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  /** 与输入框同高同位 */
  bar: { height: INPUT_HEIGHT, marginVertical: INPUT_MARGIN_Y, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
  barText: { fontWeight: '600' },
  card: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    marginHorizontal: spacing.sm, marginBottom: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderRadius: radius.card,
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 2 }, elevation: 6,
  },
  status: { flex: 1, gap: spacing.md },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  targets: { flexDirection: 'row', gap: spacing.sm },
  target: { flex: 1, height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, borderRadius: radius.pill },
  dot: { width: 10, height: 10, borderRadius: 5 },
  time: { fontVariant: ['tabular-nums'] },
  hint: { flex: 1, textAlign: 'right' },
  convertedCard: { paddingVertical: spacing.sm },
  convertedLabel: { flex: 1 },
  translate: { height: 32, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, borderRadius: radius.pill },
});
