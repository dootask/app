import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { showDialog } from '../../../ui/Dialog';
import { BottomSheet, SheetScrollView } from '../../../ui/BottomSheet';
import { FilledInput } from '../../../ui/FilledInput';
import { t } from '../../../ui/i18n';
import { SheetAction, SheetAdd, sheetForm } from '../../../ui/SheetForm';
import { type Colors, spacing, typography } from '../../../ui/tokens';
import type { WordChainEntry } from '../message/types';

export const WORD_CHAIN_TEXTS = [
  '发起接龙', '接龙结果', '发送', '接龙', '请输入接龙主题', '可填写接龙格式', '请输入接龙内容', '[example_label].例', '[initiator_label].由',
  '发起，参与接龙目前共(*)人', '重复内容将不再计入接龙结果', '返回编辑', '继续发送', '添加', '加载失败', '发送失败',
] as const;

/** 发起接龙（msgId 为空）或参与接龙：主题和示例只有发起时能写；名单里只能改自己的条目 */
export function WordChainSheet({ msgId, userId, creatorName, colors, load, onSend, onClose }: {
  msgId?: number;
  userId: number;
  creatorName: string;
  colors: Colors;
  load: (id?: number) => Promise<{ text: string; list: WordChainEntry[]; nickname: string }>;
  onSend: (id: number | undefined, text: string, list: WordChainEntry[]) => Promise<void>;
  onClose: () => void;
}) {
  const creating = !msgId;
  const seed = useRef(0);
  const [nickname, setNickname] = useState('');
  const [text, setText] = useState('');
  const [list, setList] = useState<WordChainEntry[] | null>(null);
  const [original, setOriginal] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    load(msgId).then((data) => {
      setNickname(data.nickname);
      if (msgId) {
        setText(data.text);
        setList(data.list);
        setOriginal(JSON.stringify(data.list));
        return;
      }
      const now = Date.now();
      setText(`#${t('接龙')} \n`);
      setList([
        { id: now, type: 'case', userid: userId, text: '' },
        { id: now + 1, type: 'text', userid: userId, text: data.nickname },
      ]);
    }).catch((error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('加载失败'), type: 'error' });
      onClose();
    });
  }, [msgId, userId, load, onClose]);

  const entries = list?.filter((item) => item.type !== 'case') ?? [];
  const example = list?.find((item) => item.type === 'case');
  const canSend = !!list && !!text.trim() && (creating || JSON.stringify(list) !== original);

  const change = (id: number, value: string) => {
    setList((items) => items && items.map((item) => (item.id === id ? { ...item, text: value } : item)));
  };
  const add = () => {
    seed.current += 1;
    setList((items) => items && [...items, { id: Date.now() + seed.current, type: 'text', userid: userId, text: nickname }]);
  };
  const send = (close: () => void) => {
    if (!list) return;
    // 空的示例不发；相同内容只留第一条
    const unique = list.filter((item, index) => (item.text || item.type !== 'case') && list.findIndex((other) => other.text === item.text) === index);
    setSending(true);
    onSend(msgId, text, unique).then(close).catch((error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('发送失败'), type: 'error' });
      setSending(false);
    });
  };
  const submit = (close: () => void) => {
    const texts = entries.map((item) => item.text);
    if (new Set(texts).size === texts.length) {
      send(close);
      return;
    }
    showDialog({ title: t('重复内容将不再计入接龙结果'), buttons: [
      { text: t('返回编辑'), style: 'cancel' },
      { text: t('继续发送'), onPress: () => send(close) },
    ] });
  };

  return (
    <BottomSheet
      list
      title={t(creating ? '发起接龙' : '接龙结果')}
      fill
      onClose={onClose}
      right={({ close }) => <SheetAction label={t('发送')} disabled={!canSend} busy={sending} colors={colors} onPress={() => submit(close)} />}
    >
      {!list ? <ActivityIndicator style={styles.loading} color={colors.text3} /> : (
        <SheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={sheetForm.body}>
          <Text style={[typography.footnote, sheetForm.inset, { color: colors.text3 }]}>
            {`${t('[initiator_label].由')} ${creatorName} ${t('发起，参与接龙目前共(*)人', entries.length)}`}
          </Text>
          <FilledInput value={text} onChangeText={setText} editable={creating} autoFocus={creating} multiline placeholder={t('请输入接龙主题')} style={sheetForm.inset} />
          <View style={[styles.entries, sheetForm.inset]}>
            {example && (creating || !!example.text) && (
              <Entry label={t('[example_label].例')} value={example.text} placeholder={t('可填写接龙格式')} editable={creating} colors={colors} onChange={(value) => change(example.id, value)} />
            )}
            {entries.map((item, index) => (
              <Entry key={item.id} label={String(index + 1)} value={item.text} placeholder={t('请输入接龙内容')} editable={item.userid === userId} colors={colors} onChange={(value) => change(item.id, value)} />
            ))}
            <SheetAdd label={t('添加')} colors={colors} onPress={add} />
          </View>
        </SheetScrollView>
      )}
    </BottomSheet>
  );
}

/** 一条接龙：左侧序号（示例为「例」），只能改自己的 */
function Entry({ label, value, placeholder, editable, colors, onChange }: {
  label: string; value: string; placeholder: string; editable: boolean; colors: Colors; onChange: (value: string) => void;
}) {
  return (
    <FilledInput
      value={value}
      onChangeText={onChange}
      editable={editable}
      placeholder={placeholder}
      leading={<Text style={[typography.subhead, styles.label, { color: colors.text3 }]}>{label}</Text>}
    />
  );
}

const styles = StyleSheet.create({
  loading: { marginVertical: spacing.xxl },
  entries: { gap: spacing.sm },
  label: { minWidth: 22 },
});
