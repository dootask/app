import { Check, Square, SquareCheck, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GroupAvatar, UserAvatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { type Colors, inputTypography, radius, spacing, typography } from '../../ui/tokens';
import type { ForwardTarget } from './useDialogSession';

export const FORWARD_TEXTS = ['转发', '合并转发', '搜索', '留言', '关闭', '不显示原发送者信息', 'AI开启新会话', '最多选择(*)个会话', '暂无', '加载失败', '操作失败'] as const;

/** 服务端一次最多发往的会话数 */
const MAX_TARGETS = 50;
const SEARCH_DELAY = 300;

/**
 * 会话选择页（转发消息、发送任务共用）：最近会话 + 搜索、多选，底部可写留言；sourceOption 时可开关原发送者；
 * 选了 AI 时可开关「AI开启新会话」（开启时 aiNew 为 true，aiUserids 为选中的 AI）
 */
export function ForwardPicker({ title, action, sourceOption, colors, loadTargets, onSubmit, onClose }: {
  title: string;
  action: string;
  sourceOption: boolean;
  colors: Colors;
  loadTargets: (key: string) => Promise<{ targets: ForwardTarget[]; showSource: boolean; aiNew: boolean }>;
  onSubmit: (options: { targets: string[]; showSource: boolean; message: string; aiNew?: boolean; aiUserids: number[] }) => Promise<void>;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [key, setKey] = useState('');
  const [list, setList] = useState<ForwardTarget[] | null>(null);
  const [failed, setFailed] = useState(false);
  // 选中的目标（搜索换了列表也要记得哪些是 AI）
  const [selected, setSelected] = useState<ForwardTarget[]>([]);
  const [message, setMessage] = useState('');
  const [hideSource, setHideSource] = useState<boolean | null>(null);
  const [aiNew, setAiNew] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      loadTargets(key).then((res) => {
        if (stale) return;
        setList(res.targets);
        setFailed(false);
        setHideSource((current) => current ?? !res.showSource);
        setAiNew((current) => current ?? res.aiNew);
      }).catch(() => {
        if (!stale) setFailed(true);
      });
    }, key ? SEARCH_DELAY : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key, loadTargets]);

  const toggle = (target: ForwardTarget) => {
    if (selected.some((item) => item.id === target.id)) {
      setSelected(selected.filter((item) => item.id !== target.id));
    } else if (selected.length >= MAX_TARGETS) {
      showToast({ message: t('最多选择(*)个会话', MAX_TARGETS) });
    } else {
      setSelected([...selected, target]);
    }
  };
  const aiUserids = selected.filter((item) => item.ai).map((item) => Number(item.id.slice(2)));
  const submit = () => {
    setSending(true);
    onSubmit({
      targets: selected.map((item) => item.id),
      showSource: !hideSource,
      message: message.trim(),
      aiNew: aiUserids.length > 0 ? !!aiNew : undefined,
      aiUserids,
    }).catch((error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
      setSending(false);
    });
  };
  const canSend = selected.length > 0 && !sending;
  // 底部让出键盘与安全区中高的那个：键盘弹出时输入栏直接贴着键盘，不再多出安全区空白
  const keyboard = useReanimatedKeyboardAnimation();
  const pageStyle = useAnimatedStyle(() => ({ paddingBottom: Math.max(insets.bottom, -keyboard.height.get()) }));

  return (
    <Modal visible animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[styles.page, { backgroundColor: colors.surface, paddingTop: insets.top }, pageStyle]}>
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
              const on = selected.some((target) => target.id === item.id);
              return (
                <Pressable onPress={() => toggle(item)} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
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
        <View style={[styles.footer, { borderTopColor: colors.separator, paddingBottom: spacing.sm }]}>
          {(aiUserids.length > 0 || sourceOption) && (
            <View style={styles.options}>
              {aiUserids.length > 0 && <OptionRow label={t('AI开启新会话')} value={!!aiNew} onChange={setAiNew} colors={colors} />}
              {sourceOption && <OptionRow label={t('不显示原发送者信息')} value={!!hideSource} onChange={setHideSource} colors={colors} />}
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
      </Animated.View>
    </Modal>
  );
}

/** 底部勾选项：方框图标 + 文字，整行可点（两端一致，不用平台 Switch） */
function OptionRow({ label, value, onChange, colors }: { label: string; value: boolean; onChange: (value: boolean) => void; colors: Colors }) {
  return (
    <Pressable onPress={() => onChange(!value)} hitSlop={{ left: 8, right: 8 }} style={({ pressed }) => [styles.option, pressed && { opacity: 0.6 }]}>
      <Icon icon={value ? SquareCheck : Square} color={value ? colors.primary : colors.text3} size={22} />
      <Text style={[typography.callout, { color: colors.text2 }]}>{label}</Text>
    </Pressable>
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
  // 勾选行字号、图标与下方输入框协调，两行紧凑排列
  options: { alignItems: 'flex-start', gap: spacing.xs },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
  send: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  message: { flex: 1, minHeight: 40, paddingVertical: 0, paddingHorizontal: spacing.md, borderRadius: radius.block },
  sendButton: { minWidth: 72, minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
});
