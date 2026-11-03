import { ChevronDown, Sparkles } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../../ui/BottomSheet';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../../ui/tokens';
import type { MenuRequest } from '../ActionMenu';
import type { ViewRef } from '../parts';
import type { ComposeEvent, ComposeModels, DialogAi } from './api';

export const COMPOSE_TEXTS = [
  'AI 生成', '请简要描述消息的主题、语气或要点，AI 将生成完整消息', '生成', '重新生成', '应用此内容', '停止', 'AI 未生成内容', '生成失败',
] as const;

type Phase = 'idle' | 'running' | 'done' | 'error';

const FOCUS_DELAY = 250;

/**
 * 输入区 AI 生成：写需求、选模型，流式看到生成的消息，「使用」替换输入栏的内容
 * 参考会话信息、最近消息、正在回复的消息与输入栏草稿（由网页组装）
 */
export function AiComposeSheet({ api, colors, getDraft, replyId, onApply, openMenu, onClose }: {
  api: DialogAi; colors: Colors; getDraft: () => string; replyId?: number; onApply: (text: string) => void;
  openMenu: (request: MenuRequest) => void; onClose: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [models, setModels] = useState<ComposeModels | null>(null);
  const [model, setModel] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const current = useRef<string | null>(null);
  const modelRef = useRef<ViewRef>(null);
  const promptRef = useRef<ComponentRef<typeof TextInput>>(null);

  // 不用 autoFocus：它早于 BottomSheet 打开时收键盘，键盘会被收掉；等弹窗滑上来再聚焦
  useEffect(() => {
    const timer = setTimeout(() => promptRef.current?.focus(), FOCUS_DELAY);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    api.composeModels().then((res) => {
      setModels(res);
      setModel((value) => value || res.current);
    }).catch(() => {});
  }, [api]);

  useEffect(() => {
    const off = api.onCompose((event: ComposeEvent) => {
      if (event.id !== current.current) return;
      setText(event.text);
      if (event.status === 'running') return;
      current.current = null;
      if (event.status === 'error') {
        setError(event.error || t('生成失败'));
        setPhase('error');
      } else {
        setPhase(event.status === 'cancelled' && !event.text ? 'idle' : 'done');
      }
    });
    // 关闭时停止还在生成的
    return () => {
      off();
      if (current.current) api.composeCancel(current.current).catch(() => {});
    };
  }, [api]);

  const options = models?.groups.flatMap((group) => group.options) ?? [];
  const modelLabel = options.find((option) => option.id === model)?.label ?? '';

  const generate = () => {
    const value = prompt.trim();
    if (!value || !model || phase === 'running') return;
    setPhase('running');
    setText('');
    setError('');
    api.compose({ prompt: value, model, draft: getDraft(), replyId }).then((id) => {
      current.current = id;
    }, (err: unknown) => {
      setError((err instanceof Error && err.message) || t('生成失败'));
      setPhase('error');
    });
  };

  const stop = () => {
    if (current.current) api.composeCancel(current.current).catch(() => {});
  };

  const pickModel = () => {
    if (!models || phase === 'running') return;
    modelRef.current?.measureInWindow((x, y, width, height) => {
      openMenu({
        anchor: { x, y, width, height },
        align: 'left',
        inset: spacing.page,
        groups: models.groups.map((group) => group.options.map((option) => ({
          key: option.id,
          label: option.label,
          checked: option.id === model,
          onPress: () => setModel(option.id),
        }))),
      });
    });
  };

  const running = phase === 'running';
  const canGenerate = !!prompt.trim() && !!model;
  return (
    <BottomSheet title={t('AI 生成')} onClose={onClose}>
      {({ close }) => (
        <View style={styles.body}>
          <TextInput
            ref={promptRef}
            value={prompt}
            onChangeText={setPrompt}
            placeholder={t('请简要描述消息的主题、语气或要点，AI 将生成完整消息')}
            placeholderTextColor={colors.text4}
            multiline
            editable={!running}
            style={[typography.body, styles.prompt, { color: colors.text, backgroundColor: colors.fill }]}
          />
          {options.length > 0 && (
            <Pressable ref={modelRef} onPress={pickModel} hitSlop={6} style={({ pressed: down }) => [styles.model, down && styles.pressed]}>
              <Icon icon={Sparkles} color={colors.text3} size={14} />
              <Text style={[typography.footnote, { color: colors.text2 }]} numberOfLines={1}>{modelLabel}</Text>
              <Icon icon={ChevronDown} color={colors.text3} size={14} />
            </Pressable>
          )}
          {(running || !!text) && (
            <ScrollView style={[styles.preview, { backgroundColor: colors.surface2, borderColor: colors.separator }]} contentContainerStyle={styles.previewContent}>
              {text ? <Text style={[typography.body, { color: colors.text }]} selectable>{text}</Text> : <ActivityIndicator color={colors.text3} />}
            </ScrollView>
          )}
          {!!error && <Text style={[typography.footnote, { color: colors.danger }]}>{error}</Text>}
          <View style={styles.buttons}>
            {running && (
              <Button label={t('停止')} colors={colors} onPress={stop} />
            )}
            {!running && phase === 'done' && (
              <>
                <Button label={t('重新生成')} colors={colors} disabled={!canGenerate} onPress={generate} />
                <Button
                  label={t('应用此内容')}
                  colors={colors}
                  primary
                  onPress={() => {
                    if (!text.trim()) {
                      showToast({ message: t('AI 未生成内容'), type: 'error' });
                      return;
                    }
                    onApply(text.trim());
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
  preview: { maxHeight: 240, borderRadius: radius.block, borderWidth: StyleSheet.hairlineWidth },
  previewContent: { padding: spacing.md },
  buttons: { flexDirection: 'row', gap: spacing.sm },
  button: { flex: 1, height: 44, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontWeight: '600' },
  disabled: { opacity: 0.4 },
});
