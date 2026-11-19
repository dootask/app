import { Plus, X } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../../ui/BottomSheet';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { LineInput } from '../../../ui/LineInput';
import { type Colors, inputTypography, radius, spacing, typography } from '../../../ui/tokens';

export const VOTE_SHEET_TEXTS = [
  '发起投票', '发送', '请输入投票主题', '请输入选项内容', '添加选项', '允许多选', '匿名投票', '发送失败',
] as const;

/** 至少要有的选项数（与网页一致） */
const OPTIONS_MIN = 2;

let optionSeq = 0;

function newOption() {
  optionSeq += 1;
  return { id: optionSeq, text: '' };
}

/** 发起投票 */
export function VoteSheet({ colors, onSend, onClose }: {
  colors: Colors;
  onSend: (vote: { text: string; list: { id: number; text: string }[]; multiple: boolean; anonymous: boolean }) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [options, setOptions] = useState(() => Array.from({ length: OPTIONS_MIN }, newOption));
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [sending, setSending] = useState(false);

  const filled = options.filter((option) => option.text.trim());
  const canSend = !!text.trim() && filled.length >= OPTIONS_MIN && filled.length === options.length && !sending;

  return (
    <BottomSheet
      title={t('发起投票')}
      fill
      onClose={onClose}
      right={({ close }) => (
        <Pressable
          hitSlop={8}
          disabled={!canSend}
          onPress={() => {
            setSending(true);
            onSend({ text: text.trim(), list: options.map((option) => ({ id: option.id, text: option.text.trim() })), multiple, anonymous }).then(close).catch((error: unknown) => {
              showToast({ message: (error instanceof Error && error.message) || t('发送失败'), type: 'error' });
              setSending(false);
            });
          }}
        >
          {sending
            ? <ActivityIndicator color={colors.text3} />
            : <Text style={[typography.body, { color: canSend ? colors.primaryText : colors.text4 }]}>{t('发送')}</Text>}
        </Pressable>
      )}
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        <TextInput
          value={text}
          onChangeText={setText}
          autoFocus
          multiline
          textAlignVertical="top"
          placeholder={t('请输入投票主题')}
          placeholderTextColor={colors.text3}
          style={[typography.body, styles.topic, { backgroundColor: colors.fill, color: colors.text }]}
        />
        <View style={styles.options}>
          {options.map((option) => (
            <View key={option.id} style={[styles.option, { backgroundColor: colors.fill }]}>
              <LineInput
                value={option.text}
                onChangeText={(value) => setOptions((list) => list.map((item) => (item.id === option.id ? { ...item, text: value } : item)))}
                placeholder={t('请输入选项内容')}
                placeholderTextColor={colors.text3}
                style={[inputTypography.body, styles.optionInput, { color: colors.text }]}
              />
              {options.length > OPTIONS_MIN && (
                <Pressable hitSlop={8} onPress={() => setOptions((list) => list.filter((item) => item.id !== option.id))}>
                  <Icon icon={X} color={colors.text3} size={18} />
                </Pressable>
              )}
            </View>
          ))}
          <Pressable
            onPress={() => setOptions((list) => [...list, newOption()])}
            style={({ pressed }) => [styles.add, pressed && { backgroundColor: colors.fillPressed }]}
          >
            <Icon icon={Plus} color={colors.primaryText} size={18} />
            <Text style={[typography.body, { color: colors.primaryText }]}>{t('添加选项')}</Text>
          </Pressable>
        </View>
        <View style={styles.switchRow}>
          <Text style={[typography.body, { color: colors.text }]}>{t('允许多选')}</Text>
          <Switch value={multiple} onValueChange={setMultiple} />
        </View>
        <View style={styles.switchRow}>
          <Text style={[typography.body, { color: colors.text }]}>{t('匿名投票')}</Text>
          <Switch value={anonymous} onValueChange={setAnonymous} />
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing.page, paddingBottom: spacing.xxl, gap: spacing.md },
  topic: { minHeight: 88, maxHeight: 160, borderRadius: radius.block, padding: spacing.md },
  options: { gap: spacing.sm },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.block, paddingHorizontal: spacing.md },
  optionInput: { flex: 1, minHeight: 44, paddingVertical: spacing.sm },
  add: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.block },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
});
