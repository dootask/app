import { Check, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GroupAvatar, UserAvatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { type Colors, inputTypography, radius, spacing, typography } from '../../ui/tokens';
import type { ForwardTarget } from './useDialogSession';

export const FORWARD_TEXTS = ['转发', '合并转发', '搜索', '留言', '关闭', '不显示原发送者信息', '最多选择(*)个会话', '暂无', '加载失败', '操作失败'] as const;

/** 服务端一次最多发往的会话数 */
const MAX_TARGETS = 50;
const SEARCH_DELAY = 300;

/**
 * 会话选择页（转发消息、发送任务共用）：最近会话 + 搜索、多选，底部可写留言；sourceOption 时可开关原发送者
 */
export function ForwardPicker({ title, action, sourceOption, colors, loadTargets, onSubmit, onClose }: {
  title: string;
  action: string;
  sourceOption: boolean;
  colors: Colors;
  loadTargets: (key: string) => Promise<{ targets: ForwardTarget[]; showSource: boolean }>;
  onSubmit: (options: { targets: string[]; showSource: boolean; message: string }) => Promise<void>;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [key, setKey] = useState('');
  const [list, setList] = useState<ForwardTarget[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [hideSource, setHideSource] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      loadTargets(key).then((res) => {
        if (stale) return;
        setList(res.targets);
        setFailed(false);
        setHideSource((current) => current ?? !res.showSource);
      }).catch(() => {
        if (!stale) setFailed(true);
      });
    }, key ? SEARCH_DELAY : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key, loadTargets]);

  const toggle = (id: string) => {
    if (selected.includes(id)) {
      setSelected(selected.filter((item) => item !== id));
    } else if (selected.length >= MAX_TARGETS) {
      showToast({ message: t('最多选择(*)个会话', MAX_TARGETS) });
    } else {
      setSelected([...selected, id]);
    }
  };
  const submit = () => {
    setSending(true);
    onSubmit({ targets: selected, showSource: !hideSource, message: message.trim() }).catch((error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
      setSending(false);
    });
  };
  const canSend = selected.length > 0 && !sending;

  return (
    <Modal visible animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={[styles.page, { backgroundColor: colors.surface, paddingTop: insets.top }]}>
        <View style={styles.bar}>
          <Pressable hitSlop={8} onPress={onClose} accessibilityLabel={t('关闭')} style={styles.barButton}>
            <Icon icon={X} color={colors.text} size={24} />
          </Pressable>
          <Text style={[typography.title2, styles.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
          <View style={styles.barButton} />
        </View>
        <TextInput
          value={key}
          onChangeText={setKey}
          placeholder={t('搜索')}
          placeholderTextColor={colors.text3}
          style={[inputTypography.body, styles.search, { backgroundColor: colors.fill, color: colors.text }]}
        />
        {!list && !failed && <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
        {failed && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>}
        {!!list && (
          <FlatList
            style={styles.list}
            data={list}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('暂无')}</Text>}
            renderItem={({ item }) => {
              const on = selected.includes(item.id);
              return (
                <Pressable onPress={() => toggle(item.id)} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
                  <View style={[styles.check, { borderColor: on ? colors.primary : colors.text4 }, on && { backgroundColor: colors.primary }]}>
                    {on && <Icon icon={Check} color="#FFFFFF" size={14} />}
                  </View>
                  {item.group
                    ? <GroupAvatar uri={item.avatar} groupType={item.group} size={40} />
                    : <UserAvatar userid={Number(item.id.slice(2))} uri={item.avatar} name={item.name} bot={item.bot} size={40} />}
                  <Text style={[typography.body, styles.name, { color: colors.text }]} numberOfLines={1}>{item.name}</Text>
                </Pressable>
              );
            }}
          />
        )}
        <View style={[styles.footer, { borderTopColor: colors.separator, paddingBottom: insets.bottom + spacing.sm }]}>
          {sourceOption && (
            <View style={styles.option}>
              <Text style={[typography.subhead, styles.name, { color: colors.text2 }]}>{t('不显示原发送者信息')}</Text>
              <Switch value={!!hideSource} onValueChange={setHideSource} trackColor={{ true: colors.primary }} />
            </View>
          )}
          <View style={styles.send}>
            <TextInput
              value={message}
              onChangeText={setMessage}
              placeholder={t('留言')}
              placeholderTextColor={colors.text3}
              style={[inputTypography.body, styles.message, { backgroundColor: colors.fill, color: colors.text }]}
            />
            <Pressable disabled={!canSend} onPress={submit} style={[styles.sendButton, { backgroundColor: canSend ? colors.primary : colors.fill }]}>
              {sending
                ? <ActivityIndicator color="#FFFFFF" />
                : <Text style={[typography.subhead, { color: canSend ? '#FFFFFF' : colors.text3 }]}>{action}{selected.length > 0 ? ` ${selected.length}` : ''}</Text>}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: spacing.sm },
  barButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center' },
  search: { marginHorizontal: spacing.page, marginBottom: spacing.sm, minHeight: 40, paddingVertical: 0, paddingHorizontal: spacing.md, borderRadius: radius.block },
  list: { flex: 1 },
  placeholder: { flex: 1, paddingVertical: spacing.xxl, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 60, paddingHorizontal: spacing.page },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  name: { flex: 1 },
  footer: { gap: spacing.sm, paddingHorizontal: spacing.page, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  send: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  message: { flex: 1, minHeight: 40, paddingVertical: 0, paddingHorizontal: spacing.md, borderRadius: radius.block },
  sendButton: { minWidth: 72, minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
});
