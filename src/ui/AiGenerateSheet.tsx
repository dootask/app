import { ChevronDown, Sparkles } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../bridge/modules/eeui/ToastHost';
import { showActionSheet } from './ActionSheet';
import { BottomSheet } from './BottomSheet';
import { Icon } from './Icon';
import { t } from './i18n';
import { MatrixLoader } from './MatrixLoader';
import { pressed, radius, spacing, typography, type Colors } from './tokens';

export const GENERATE_TEXTS = ['AI 生成', '生成', '重新生成', '应用此内容', '停止', 'AI 未生成内容', '生成失败', '生成中'] as const;

export interface GenerateModels {
  groups: { label: string; options: { id: string; label: string }[] }[];
  /** 上次用的（或默认的）模型 id */
  current: string;
}

export type GenerateStatus = 'running' | 'done' | 'error' | 'cancelled';

export interface GenerateEvent<R> {
  id: string;
  status: GenerateStatus;
  error?: string;
  /** 目前生成到的结果 */
  result: R;
}

/** 生成的来源：可选模型、发起（返回生成 id）、停止、订阅生成内容 */
export interface GenerateSource<R> {
  models: () => Promise<GenerateModels>;
  start: (prompt: string, model: string) => Promise<string>;
  cancel: (id: string) => Promise<unknown>;
  subscribe: (listener: (event: GenerateEvent<R>) => void) => () => void;
}

type Phase = 'idle' | 'running' | 'done' | 'error';

const FOCUS_DELAY = 250;

/**
 * AI 生成弹窗：写要求、选模型，边生成边预览，「应用此内容」交给调用方
 * 会话输入区（生成消息）、新建任务（生成标题、描述与子任务）共用；关闭时停止还在生成的
 * - allowEmpty：要求可以不写（按已有内容直接生成）
 * - isEmpty：结果里没有可用的内容（应用时提示）
 */
export function AiGenerateSheet<R>({ source, colors, placeholder, allowEmpty, isEmpty, renderResult, onApply, onClose }: {
  source: GenerateSource<R>; colors: Colors; placeholder: string; allowEmpty?: boolean;
  isEmpty: (result: R) => boolean; renderResult: (result: R) => ReactNode; onApply: (result: R) => void; onClose: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [models, setModels] = useState<GenerateModels | null>(null);
  const [model, setModel] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [result, setResult] = useState<R | null>(null);
  const [error, setError] = useState('');
  const current = useRef<string | null>(null);
  const promptRef = useRef<ComponentRef<typeof TextInput>>(null);

  // 不用 autoFocus：它早于 BottomSheet 打开时收键盘，键盘会被收掉；等弹窗滑上来再聚焦
  useEffect(() => {
    const timer = setTimeout(() => promptRef.current?.focus(), FOCUS_DELAY);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    source.models().then((res) => {
      setModels(res);
      setModel((value) => value || res.current);
    }).catch(() => {});
  }, [source]);

  useEffect(() => {
    const off = source.subscribe((event) => {
      if (event.id !== current.current) return;
      setResult(event.result);
      if (event.status === 'running') return;
      current.current = null;
      if (event.status === 'error') {
        setError(event.error || t('生成失败'));
        setPhase('error');
      } else {
        setPhase(event.status === 'cancelled' && isEmpty(event.result) ? 'idle' : 'done');
      }
    });
    return () => {
      off();
      if (current.current) source.cancel(current.current).catch(() => {});
    };
    // isEmpty 只是判断函数，换了不必重新订阅
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  const options = models?.groups.flatMap((group) => group.options) ?? [];
  const modelLabel = options.find((option) => option.id === model)?.label ?? '';
  const running = phase === 'running';
  const canGenerate = (allowEmpty || !!prompt.trim()) && !!model;

  const generate = () => {
    if (!canGenerate || running) return;
    setPhase('running');
    setResult(null);
    setError('');
    source.start(prompt.trim(), model).then((id) => {
      current.current = id;
    }, (err: unknown) => {
      setError((err instanceof Error && err.message) || t('生成失败'));
      setPhase('error');
    });
  };

  const stop = () => {
    if (current.current) source.cancel(current.current).catch(() => {});
  };

  const pickModel = () => {
    if (!models || running) return;
    showActionSheet({
      groups: models.groups.map((group) => group.options.map((option) => ({
        key: option.id,
        label: option.label,
        checked: option.id === model,
        onPress: () => setModel(option.id),
      }))),
    });
  };

  const hasResult = result !== null && !isEmpty(result);
  return (
    <BottomSheet title={t('AI 生成')} onClose={onClose}>
      {({ close }) => (
        <View style={styles.body}>
          <TextInput
            ref={promptRef}
            value={prompt}
            onChangeText={setPrompt}
            placeholder={placeholder}
            placeholderTextColor={colors.text4}
            multiline
            editable={!running}
            style={[typography.body, styles.prompt, { color: colors.text, backgroundColor: colors.fill }]}
          />
          {options.length > 0 && (
            <Pressable onPress={pickModel} hitSlop={6} style={({ pressed: down }) => [styles.model, down && styles.pressed]}>
              <Icon icon={Sparkles} color={colors.text3} size={14} />
              <Text style={[typography.footnote, { color: colors.text2 }]} numberOfLines={1}>{modelLabel}</Text>
              <Icon icon={ChevronDown} color={colors.text3} size={14} />
            </Pressable>
          )}
          {(running || hasResult) && (
            <ScrollView style={[styles.preview, { backgroundColor: colors.surface2, borderColor: colors.separator }]} contentContainerStyle={styles.previewContent}>
              {hasResult && renderResult(result)}
              {running && (
                <View style={styles.loading}>
                  <MatrixLoader size={14} color={colors.text3} />
                  <Text style={[typography.footnote, { color: colors.text3 }]}>{t('生成中')}</Text>
                </View>
              )}
            </ScrollView>
          )}
          {!!error && <Text style={[typography.footnote, { color: colors.danger }]}>{error}</Text>}
          <View style={styles.buttons}>
            {running && <Button label={t('停止')} colors={colors} onPress={stop} />}
            {!running && phase === 'done' && (
              <>
                <Button label={t('重新生成')} colors={colors} disabled={!canGenerate} onPress={generate} />
                <Button
                  label={t('应用此内容')}
                  colors={colors}
                  primary
                  onPress={() => {
                    if (!hasResult) {
                      showToast({ message: t('AI 未生成内容'), type: 'error' });
                      return;
                    }
                    onApply(result);
                    close();
                  }}
                />
              </>
            )}
            {!running && phase !== 'done' && <Button label={t('生成')} colors={colors} primary disabled={!canGenerate} onPress={generate} />}
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

function Button({ label, colors, primary, disabled, onPress }: {
  label: string; colors: Colors; primary?: boolean; disabled?: boolean; onPress: () => void;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed: down }) => [
        styles.button,
        { backgroundColor: primary ? colors.primary : colors.fill },
        disabled && styles.disabled,
        down && (primary ? { opacity: pressed.primaryOpacity } : { backgroundColor: colors.fillPressed }),
      ]}
    >
      <Text style={[typography.callout, styles.buttonText, { color: primary ? '#FFFFFF' : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing.page, paddingTop: spacing.xs, gap: spacing.md },
  prompt: { minHeight: 88, maxHeight: 160, borderRadius: radius.block, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.sm, textAlignVertical: 'top' },
  model: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start' },
  pressed: { opacity: pressed.iconOpacity },
  preview: { maxHeight: 320, borderRadius: radius.block, borderWidth: StyleSheet.hairlineWidth },
  previewContent: { padding: spacing.md, gap: spacing.sm },
  loading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  buttons: { flexDirection: 'row', gap: spacing.sm },
  button: { flex: 1, height: 44, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontWeight: '600' },
  disabled: { opacity: 0.4 },
});
