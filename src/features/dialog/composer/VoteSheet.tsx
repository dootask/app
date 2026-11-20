import { X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { BottomSheet, SheetScrollView } from '../../../ui/BottomSheet';
import { FilledInput } from '../../../ui/FilledInput';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { ListRow } from '../../../ui/List';
import { SheetAction, SheetAdd, SheetCard, sheetForm } from '../../../ui/SheetForm';
import { type Colors, pressed, spacing } from '../../../ui/tokens';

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
  const canSend = !!text.trim() && filled.length >= OPTIONS_MIN && filled.length === options.length;

  const send = (close: () => void) => {
    setSending(true);
    onSend({ text: text.trim(), list: options.map((option) => ({ id: option.id, text: option.text.trim() })), multiple, anonymous }).then(close).catch((error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('发送失败'), type: 'error' });
      setSending(false);
    });
  };

  return (
    <BottomSheet
      list
      title={t('发起投票')}
      fill
      onClose={onClose}
      right={({ close }) => <SheetAction label={t('发送')} disabled={!canSend} busy={sending} colors={colors} onPress={() => send(close)} />}
    >
      <SheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={sheetForm.body}>
        <FilledInput value={text} onChangeText={setText} autoFocus multiline placeholder={t('请输入投票主题')} style={sheetForm.inset} />
        <View style={[styles.options, sheetForm.inset]}>
          {options.map((option) => (
            <FilledInput
              key={option.id}
              value={option.text}
              onChangeText={(value) => setOptions((list) => list.map((item) => (item.id === option.id ? { ...item, text: value } : item)))}
              placeholder={t('请输入选项内容')}
              trailing={options.length > OPTIONS_MIN && (
                <Pressable
                  hitSlop={8}
                  onPress={() => setOptions((list) => list.filter((item) => item.id !== option.id))}
                  style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}
                >
                  <Icon icon={X} color={colors.text3} size={18} />
                </Pressable>
              )}
            />
          ))}
          <SheetAdd label={t('添加选项')} colors={colors} onPress={() => setOptions((list) => [...list, newOption()])} />
        </View>
        <SheetCard colors={colors}>
          <ListRow label={t('允许多选')} switchValue={multiple} onSwitch={setMultiple} colors={colors} />
          <ListRow label={t('匿名投票')} switchValue={anonymous} onSwitch={setAnonymous} colors={colors} />
        </SheetCard>
      </SheetScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  options: { gap: spacing.sm },
});
