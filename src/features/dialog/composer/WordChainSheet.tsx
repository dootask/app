import { Plus } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { showDialog } from '../../../ui/Dialog';
import { BottomSheet } from '../../../ui/BottomSheet';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { LineInput } from '../../../ui/LineInput';
import { type Colors, inputTypography, radius, spacing, typography } from '../../../ui/tokens';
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
  const canSend = !!list && !!text.trim() && !sending && (creating || JSON.stringify(list) !== original);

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
      title={t(creating ? '发起接龙' : '接龙结果')}
      fill
      onClose={onClose}
      right={({ close }) => (
        <Pressable hitSlop={8} disabled={!canSend} onPress={() => submit(close)}>
          {sending
            ? <ActivityIndicator color={colors.text3} />
            : <Text style={[typography.body, { color: canSend ? colors.primaryText : colors.text4 }]}>{t('发送')}</Text>}
        </Pressable>
      )}
    >
      {!list ? <ActivityIndicator style={styles.loading} color={colors.text3} /> : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          <Text style={[typography.footnote, { color: colors.text3 }]}>
            {`${t('[initiator_label].由')} ${creatorName} ${t('发起，参与接龙目前共(*)人', entries.length)}`}
          </Text>
          <TextInput
            value={text}
            onChangeText={setText}
            editable={creating}
            autoFocus={creating}
            multiline
            textAlignVertical="top"
            placeholder={t('请输入接龙主题')}
            placeholderTextColor={colors.text3}
            style={[typography.body, styles.topic, { backgroundColor: colors.fill, color: creating ? colors.text : colors.text2 }]}
          />
          {example && (creating || !!example.text) && (
            <Row label={t('[example_label].例')} value={example.text} placeholder={t('可填写接龙格式')} editable={creating} colors={colors} onChange={(value) => change(example.id, value)} />
          )}
          {entries.map((item, index) => (
            <Row key={item.id} label={String(index + 1)} value={item.text} placeholder={t('请输入接龙内容')} editable={item.userid === userId} colors={colors} onChange={(value) => change(item.id, value)} />
          ))}
          <Pressable onPress={add} style={({ pressed }) => [styles.add, pressed && { backgroundColor: colors.fillPressed }]}>
            <Icon icon={Plus} color={colors.primaryText} size={18} />
            <Text style={[typography.body, { color: colors.primaryText }]}>{t('添加')}</Text>
          </Pressable>
        </ScrollView>
      )}
    </BottomSheet>
  );
}

function Row({ label, value, placeholder, editable, colors, onChange }: {
  label: string; value: string; placeholder: string; editable: boolean; colors: Colors; onChange: (value: string) => void;
}) {
  return (
    <View style={[styles.row, { backgroundColor: colors.fill }]}>
      <Text style={[typography.subhead, styles.rowLabel, { color: colors.text3 }]}>{label}</Text>
      <LineInput
        value={value}
        onChangeText={onChange}
        editable={editable}
        placeholder={placeholder}
        placeholderTextColor={colors.text3}
        style={[inputTypography.body, styles.rowInput, { color: editable ? colors.text : colors.text2 }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { marginVertical: spacing.xxl },
  body: { paddingHorizontal: spacing.page, paddingBottom: spacing.xxl, gap: spacing.sm },
  topic: { minHeight: 88, maxHeight: 140, borderRadius: radius.block, padding: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.block, paddingHorizontal: spacing.md },
  rowLabel: { minWidth: 22 },
  rowInput: { flex: 1, minHeight: 44, paddingVertical: spacing.sm },
  add: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.block },
});
