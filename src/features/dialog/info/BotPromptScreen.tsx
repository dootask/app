import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { t, useTranslations } from '../../../ui/i18n';
import { PageHeader } from '../../../ui/PageHeader';
import { radius, spacing, typography, useColors } from '../../../ui/tokens';
import { useCoverTopLayer } from '../../shared-webview/useCoverTopLayer';
import { dialogInfoApi as api } from './api';

const TEXTS = ['修改提示词', '保存', '例如：你是一个人开发的AI助手', '操作失败', '加载失败'] as const;

/** 提示词最长字数（与网页一致） */
const PROMPT_MAX = 20000;

/**
 * 修改 AI 机器人提示词（AI 单聊的会话信息页进入），只对当前会话生效
 */
export function BotPromptScreen({ dialogId }: { dialogId: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [saved, setSaved] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.prompt(dialogId).then(({ value: current }) => {
      setSaved(current);
      setValue(current);
    }).catch(() => setError(true));
  }, [dialogId]);

  const canSave = saved !== null && value !== saved && !saving;
  const save = () => {
    setSaving(true);
    api.savePrompt(dialogId, value).then(({ msg }) => {
      if (msg) showToast({ message: msg, type: 'success' });
      router.back();
    }).catch((reason: unknown) => {
      showToast({ message: (reason instanceof Error && reason.message) || t('操作失败'), type: 'error' });
      setSaving(false);
    });
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader
        title={t('修改提示词')}
        colors={colors}
        onBack={() => router.back()}
        right={saved !== null && (
          <Pressable hitSlop={8} disabled={!canSave} onPress={save} style={styles.headerAction}>
            {saving
              ? <ActivityIndicator color={colors.text3} />
              : <Text style={[typography.body, { color: canSave ? colors.primaryText : colors.text4 }]}>{t('保存')}</Text>}
          </Pressable>
        )}
      />
      {saved === null ? (
        error
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />
      ) : (
        <KeyboardAvoidingView behavior="padding" style={[styles.body, { paddingBottom: insets.bottom + spacing.md }]}>
          <TextInput
            value={value}
            onChangeText={setValue}
            multiline
            autoFocus
            maxLength={PROMPT_MAX}
            placeholder={t('例如：你是一个人开发的AI助手')}
            placeholderTextColor={colors.text3}
            textAlignVertical="top"
            style={[typography.body, styles.input, { backgroundColor: colors.surface, color: colors.text }]}
          />
          {value.length > PROMPT_MAX * 0.9 && (
            <Text style={[typography.caption, styles.counter, { color: colors.text3 }]}>{`${value.length}/${PROMPT_MAX}`}</Text>
          )}
        </KeyboardAvoidingView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  headerAction: { paddingHorizontal: spacing.md },
  body: { flex: 1, padding: spacing.page, gap: spacing.xs },
  input: { flex: 1, borderRadius: radius.card, padding: spacing.lg },
  counter: { alignSelf: 'flex-end' },
});
