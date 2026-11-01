import {
  getRecordingPermissionsAsync, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState,
  type AudioRecorder, type RecordingOptions,
} from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { Mic } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { radius, size, spacing, typography, type Colors } from '../../../ui/tokens';
import { formatSeconds } from '../message/MessageBody';
import { stopVoice } from '../message/voice';
import { deleteRecord, type LocalRecord } from '../record';

export const VOICE_TEXTS = [
  '按住说话', '说话时间太短', '未开启麦克风权限', '上滑取消，左滑转文字', '松开取消', '松开转文字', '转文字中', '转文字失败', '(*)秒后自动发送',
] as const;

/** 松手时的去向 */
type Zone = 'send' | 'cancel' | 'convert';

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
const SWIPE_DISTANCE = 56;
/** 单声道低码率：说话够用，3 分钟约 1MB */
const RECORD_OPTIONS: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 22050,
  numberOfChannels: 1,
  bitRate: 48000,
  isMeteringEnabled: true,
};

function zoneOf(dx: number, dy: number): Zone {
  if (dy <= -SWIPE_DISTANCE && -dy >= -dx) return 'cancel';
  if (dx <= -SWIPE_DISTANCE) return 'convert';
  return 'send';
}

/**
 * 按住说话：输入框为空时的麦克风按钮，松开发送，上滑取消，左滑转成文字填进输入框
 * button 放在输入栏尾部，hud 放进输入栏上方的浮层（不在录音时为 null）
 */
export function useVoiceInput({ colors, onRecorded, convert, onConverted }: {
  colors: Colors;
  onRecorded: (record: LocalRecord) => void;
  convert: (record: LocalRecord) => Promise<string>;
  onConverted: (text: string) => void;
}) {
  const recorder = useAudioRecorder(RECORD_OPTIONS);
  const [phase, setPhase] = useState<'idle' | 'recording' | 'converting'>('idle');
  const [zone, setZone] = useState<Zone>('send');
  const holdRef = useRef<Hold | null>(null);
  const zoneRef = useRef<Zone>('send');
  const latest = useRef({ onRecorded, convert, onConverted });
  useLayoutEffect(() => {
    latest.current = { onRecorded, convert, onConverted };
  });

  // 停止录音后才能再次准备，否则原生报已准备
  const settling = useRef<Promise<unknown>>(Promise.resolve());
  const stopRecorder = useCallback(() => {
    const stopped = recorder.stop();
    settling.current = stopped.catch(() => {});
    return stopped;
  }, [recorder]);

  const finish = useCallback(async (action: Zone) => {
    const hold = holdRef.current;
    holdRef.current = null;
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
      showToast({ message: t('发送失败') });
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
    try {
      latest.current.onConverted(await latest.current.convert(record));
    } catch (error) {
      showToast({ message: (error as Error).message || t('转文字失败') });
    } finally {
      deleteRecord(uri);
      setPhase('idle');
    }
  }, [recorder, stopRecorder]);

  const press = useCallback(async () => {
    const hold: Hold = { startedAt: 0 };
    holdRef.current = hold;
    zoneRef.current = 'send';
    setZone('send');
    try {
      const permission = await getRecordingPermissionsAsync();
      if (!permission.granted) {
        // 授权弹窗打断了这次按住，授权后再按一次才开始录
        holdRef.current = null;
        const requested = await requestRecordingPermissionsAsync();
        if (!requested.granted) showToast({ message: t('未开启麦克风权限') });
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
      hold.timer = setTimeout(() => void finish('send'), MAX_DURATION);
      setPhase('recording');
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } catch {
      holdRef.current = null;
      showToast({ message: t('发送失败') });
    }
  }, [recorder, stopRecorder, finish]);

  const move = useCallback((dx: number, dy: number) => {
    const next = zoneOf(dx, dy);
    if (next === zoneRef.current) return;
    zoneRef.current = next;
    setZone(next);
    Haptics.selectionAsync().catch(() => {});
  }, []);

  // 离开页面时放弃还在录的语音
  useEffect(() => () => {
    const hold = holdRef.current;
    holdRef.current = null;
    if (hold) clearTimeout(hold.timer);
    setAudioModeAsync({ allowsRecording: false }).catch(() => {});
  }, []);

  const pan = usePanGesture({
    runOnJS: true,
    enabled: phase !== 'converting',
    minDistance: 0,
    shouldCancelWhenOutside: false,
    maxPointers: 1,
    onBegin: () => void press(),
    onUpdate: (event) => move(event.translationX, event.translationY),
    onFinalize: (event) => void finish(event.canceled ? 'cancel' : zoneRef.current),
  });

  const button = (
    <GestureDetector gesture={pan}>
      <View style={styles.button}>
        <Icon icon={Mic} color={phase === 'recording' ? colors.primaryText : colors.text2} size={26} />
      </View>
    </GestureDetector>
  );

  const hud = phase === 'idle' ? null : (
    <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(100)} style={[styles.card, { backgroundColor: colors.surface }]}>
      {phase === 'recording'
        ? <RecordingStatus recorder={recorder} zone={zone} colors={colors} />
        : (
          <>
            <ActivityIndicator size="small" color={colors.primaryText} />
            <Text style={[typography.callout, { color: colors.text }]}>{t('转文字中')}</Text>
          </>
        )}
    </Animated.View>
  );

  return { button, hud };
}

/** 录音中：随音量跳动的圆点、时长、松手的去向；独立成组件，高频刷新不牵动输入栏 */
function RecordingStatus({ recorder, zone, colors }: { recorder: AudioRecorder; zone: Zone; colors: Colors }) {
  const { durationMillis, metering } = useAudioRecorderState(recorder, 100);
  // 分贝映射到 0–1，-50dB 以下算安静
  const level = Math.min(1, Math.max(0, ((metering ?? -50) + 50) / 50));
  const left = MAX_DURATION - durationMillis;
  let hint = t('上滑取消，左滑转文字');
  if (zone === 'cancel') hint = t('松开取消');
  else if (zone === 'convert') hint = t('松开转文字');
  else if (left <= COUNTDOWN_FROM) hint = t('(*)秒后自动发送', Math.max(1, Math.ceil(left / 1000)));
  let hintColor = colors.text3;
  if (zone === 'cancel') hintColor = colors.danger;
  else if (zone === 'convert') hintColor = colors.primaryText;
  return (
    <>
      <View style={[styles.dot, { backgroundColor: colors.danger, transform: [{ scale: 1 + level * 0.8 }] }]} />
      <Text style={[typography.callout, styles.time, { color: colors.text }]}>{formatSeconds(Math.floor(durationMillis / 1000))}</Text>
      <Text style={[typography.subhead, styles.hint, { color: hintColor }]} numberOfLines={1}>{hint}</Text>
    </>
  );
}

const styles = StyleSheet.create({
  button: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
  card: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    marginHorizontal: spacing.sm, marginBottom: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderRadius: radius.card,
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 2 }, elevation: 6,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  time: { fontVariant: ['tabular-nums'] },
  hint: { flex: 1, textAlign: 'right' },
});
