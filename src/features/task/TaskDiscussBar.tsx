import { MessageCircle } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { radius, spacing, typography, type Colors } from '../../ui/tokens';
import { openNativePage } from '../shared-webview/coordinator';
import { taskApi } from './api';
import { toastError } from './useTaskStatusMenu';

export const DISCUSS_TEXTS = ['输入消息...', '讨论'] as const;

const INPUT_HEIGHT = 40;
/** 讨论栏高度（不含底部安全区），页面内容底部要留出这么高 */
export const DISCUSS_BAR_HEIGHT = spacing.sm * 2 + INPUT_HEIGHT + StyleSheet.hairlineWidth;

/**
 * 进入任务对话的会话页：还没有对话时网页先创建；opening 为正在打开
 */
export function useOpenDiscussion(taskId: number) {
  const [opening, setOpening] = useState(false);
  const open = () => {
    if (opening) return;
    setOpening(true);
    taskApi.dialog(taskId)
      .then(({ dialogId }) => openNativePage('dialog', { dialogId: String(dialogId) }))
      .catch(toastError)
      .finally(() => setOpening(false));
  };
  return { opening, open };
}

/**
 * 页面底部的讨论栏：点按进入任务对话的会话页（还没有对话时网页先创建），右侧为消息数。
 * 发消息、图片、语音、草稿都在会话页里，本栏只是入口。浮在页面底部，页面内容底部自行留出它的高度。
 */
export function TaskDiscussBar({ taskId, msgNum, colors }: { taskId: number; msgNum: number; colors: Colors }) {
  const insets = useSafeAreaInsets();
  const { opening, open } = useOpenDiscussion(taskId);

  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom + spacing.sm, backgroundColor: colors.surface, borderTopColor: colors.separator }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('讨论')}
        onPress={open}
        style={({ pressed: down }) => [styles.input, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
      >
        <Text style={[typography.callout, styles.placeholder, { color: colors.text3 }]} numberOfLines={1}>{t('输入消息...')}</Text>
        <View style={styles.count}>
          {opening
            ? <ActivityIndicator size="small" color={colors.text3} />
            : <Icon icon={MessageCircle} color={colors.text2} size={20} />}
          {msgNum > 0 && !opening && (
            <Text style={[typography.footnote, { color: colors.text2 }]}>{msgNum > 999 ? '999+' : msgNum}</Text>
          )}
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: spacing.sm, paddingHorizontal: spacing.page, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flexDirection: 'row', alignItems: 'center', height: INPUT_HEIGHT, borderRadius: radius.pill, paddingLeft: spacing.lg, paddingRight: spacing.md, gap: spacing.sm },
  placeholder: { flex: 1 },
  count: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
