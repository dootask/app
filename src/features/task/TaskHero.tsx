import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Archive, ChevronDown, Circle, CircleCheck } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { inputTypography, pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { measureInWindow } from '../../../packages/chat-ui/src';
import type { Rect } from '../dialog/ActionMenu';
import { flowColor } from './api';
import type { WebTask } from './useTaskSession';

export const HERO_TEXTS = ['未完成', '已完成', '已归档', '复制成功', '任务名称'] as const;

const NAME_MAX = 255;

/**
 * 页首：所属项目 › 列表与任务编号（长按编号复制），任务名（可直接改），状态与已归档标记
 */
export function TaskHero({ task, editable, colors, onStatus, onArchived, onRename }: {
  task: WebTask;
  /** 能编辑（不是只读视角） */
  editable: boolean;
  colors: Colors;
  /** 点状态：贴着它弹状态菜单 */
  onStatus: (anchor: Rect) => void;
  /** 点已归档标记（还原归档） */
  onArchived: () => void;
  onRename: (name: string) => void;
}) {
  const statusRef = useRef<ComponentRef<typeof View>>(null);
  const crumbs = [task.projectName, task.columnName].filter(Boolean).join(' › ');

  const copyId = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    Clipboard.setStringAsync(String(task.id)).then(() => showToast({ message: t('复制成功'), type: 'success' })).catch(() => {});
  };

  const pressStatus = () => {
    if (statusRef.current) measureInWindow(statusRef.current).then(onStatus).catch(() => {});
  };

  const done = !!task.completeAt;
  return (
    <View style={styles.hero}>
      <View style={styles.crumbs}>
        <Text style={[typography.footnote, styles.crumbText, { color: colors.text3 }]} numberOfLines={1}>{crumbs}</Text>
        <Pressable onLongPress={copyId} hitSlop={8} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
          <Text style={[typography.footnote, { color: colors.text3 }]} selectable={false}>{`#${task.id}`}</Text>
        </Pressable>
      </View>
      <TaskName name={task.name} editable={editable} colors={colors} onRename={onRename} />
      <View style={styles.badges}>
        <Pressable
          ref={statusRef}
          disabled={!editable}
          onPress={pressStatus}
          style={({ pressed: down }) => [styles.badge, { backgroundColor: colors.fill }, down && { backgroundColor: colors.fillPressed }]}
        >
          {task.flow
            ? <View style={[styles.dot, { backgroundColor: flowColor(task.flow.color, task.flow.status, colors) }]} />
            : <Icon icon={done ? CircleCheck : Circle} color={done ? colors.primaryText : colors.text3} size={16} />}
          <Text style={[typography.subhead, { color: colors.text }]} numberOfLines={1}>
            {task.flow ? task.flow.name : t(done ? '已完成' : '未完成')}
          </Text>
          {editable && <Icon icon={ChevronDown} color={colors.text3} size={14} />}
        </Pressable>
        {task.archivedAt > 0 && (
          <Pressable
            disabled={!editable}
            onPress={onArchived}
            style={({ pressed: down }) => [styles.badge, { backgroundColor: colors.fill }, down && { backgroundColor: colors.fillPressed }]}
          >
            <Icon icon={Archive} color={colors.text2} size={14} />
            <Text style={[typography.subhead, { color: colors.text2 }]}>{t('已归档')}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/**
 * 任务名：直接在页首改，完成键或失焦时保存；清空时恢复原名
 */
function TaskName({ name, editable, colors, onRename }: {
  name: string; editable: boolean; colors: Colors; onRename: (name: string) => void;
}) {
  const [value, setValue] = useState(name);
  const focused = useRef(false);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // 别人改了名字（推送过来）：没在编辑时跟着换
  useEffect(() => {
    if (!focused.current) setValue(name);
  }, [name]);

  if (!editable) {
    return <Text style={[typography.title1, { color: colors.text }]} selectable>{name}</Text>;
  }

  const commit = () => {
    focused.current = false;
    const next = value.replace(/\s*\n\s*/g, ' ').trim();
    if (!next || next === name) {
      setValue(name);
      return;
    }
    setValue(next);
    onRename(next);
  };

  return (
    <TextInput
      ref={input}
      value={value}
      onChangeText={(text) => {
        // 硬件键盘的回车只会插入换行：当作完成
        if (text.includes('\n') && text.replace(/\n/g, '') === value) input.current?.blur();
        else setValue(text.replace(/\n/g, ' '));
      }}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={commit}
      multiline
      submitBehavior="blurAndSubmit"
      returnKeyType="done"
      maxLength={NAME_MAX}
      placeholder={t('任务名称')}
      placeholderTextColor={colors.text4}
      style={[inputTypography.body, styles.nameInput, typography.title1, { color: colors.text }]}
    />
  );
}

const styles = StyleSheet.create({
  hero: { paddingHorizontal: spacing.page, paddingTop: spacing.lg, paddingBottom: spacing.xl, gap: spacing.sm },
  crumbs: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  crumbText: { flex: 1 },
  // 多行输入框去掉默认内边距，与只读时的文字对齐
  nameInput: { padding: 0, margin: 0, textAlignVertical: 'top' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  badge: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs + 2, height: 32, paddingHorizontal: spacing.md, borderRadius: radius.pill, maxWidth: '100%' },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
