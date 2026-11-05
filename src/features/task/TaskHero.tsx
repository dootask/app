import { Archive, Check } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { inputTypography, pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { measureInWindow } from '../../../packages/chat-ui/src';
import type { Rect } from '../dialog/ActionMenu';
import type { WebTask } from './useTaskSession';

export const HERO_TEXTS = ['已归档', '任务名称', '标记完成', '标记未完成'] as const;

const NAME_MAX = 255;

/**
 * 卡片顶部：完成圈 + 任务名（可直接改），已归档时下面带标记（点按还原）
 */
export function TaskHero({ task, editable, colors, onToggle, onArchived, onRename }: {
  task: WebTask;
  /** 能编辑（不是只读视角） */
  editable: boolean;
  colors: Colors;
  /** 点完成圈：切换完成，有工作流时贴着它弹出状态菜单 */
  onToggle: (anchor: Rect) => void;
  /** 点已归档标记（还原归档） */
  onArchived: () => void;
  onRename: (name: string) => void;
}) {
  const checkRef = useRef<ComponentRef<typeof View>>(null);
  const done = !!task.completeAt;

  const pressCheck = () => {
    if (checkRef.current) measureInWindow(checkRef.current).then(onToggle).catch(() => {});
  };

  return (
    <View style={styles.hero}>
      <View style={styles.title}>
        <Pressable
          ref={checkRef}
          disabled={!editable}
          onPress={pressCheck}
          hitSlop={10}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: done }}
          accessibilityLabel={t(done ? '标记未完成' : '标记完成')}
          style={styles.check}
        >
          {({ pressed: down }) => (
            <View
              style={[
                styles.circle,
                done ? { backgroundColor: colors.primary, borderColor: colors.primary } : { borderColor: colors.text4 },
                down && { opacity: pressed.iconOpacity },
              ]}
            >
              {done && <Icon icon={Check} color="#FFFFFF" size={16} />}
            </View>
          )}
        </Pressable>
        <View style={styles.name}>
          <TaskName name={task.name} done={done} editable={editable} colors={colors} onRename={onRename} />
        </View>
      </View>
      {task.archivedAt > 0 && (
        <Pressable
          disabled={!editable}
          onPress={onArchived}
          style={({ pressed: down }) => [styles.badge, { backgroundColor: colors.fill }, down && { backgroundColor: colors.fillPressed }]}
        >
          <Icon icon={Archive} color={colors.text2} size={14} />
          <Text style={[typography.footnote, { color: colors.text2 }]}>{t('已归档')}</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * 任务名：直接在页首改，完成键或失焦时保存；清空时恢复原名
 */
function TaskName({ name, done, editable, colors, onRename }: {
  name: string; done: boolean; editable: boolean; colors: Colors; onRename: (name: string) => void;
}) {
  const [value, setValue] = useState(name);
  const focused = useRef(false);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // 别人改了名字（推送过来）：没在编辑时跟着换
  useEffect(() => {
    if (!focused.current) setValue(name);
  }, [name]);

  if (!editable) {
    return <Text style={[typography.title1, { color: done ? colors.text3 : colors.text }]} selectable>{name}</Text>;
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
      style={[inputTypography.body, styles.nameInput, typography.title1, { color: done ? colors.text3 : colors.text }]}
    />
  );
}

const styles = StyleSheet.create({
  hero: { paddingHorizontal: spacing.page, gap: spacing.sm },
  title: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm + 2 },
  // 圈对着第一行文字的中心：行高 28、圈 24，居中是往下 2；文字的字形整体偏下，再往下 2（iOS 字形稍高，少 0.5）
  check: { marginTop: Platform.OS === 'ios' ? 3.5 : 4 },
  circle: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  name: { flex: 1 },
  // 多行输入框去掉默认内边距，与只读时的文字对齐
  nameInput: { padding: 0, margin: 0, textAlignVertical: 'top' },
  badge: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start', height: 26,
    paddingHorizontal: spacing.sm + 2, borderRadius: radius.pill, marginLeft: 24 + spacing.sm + 2,
  },
});
