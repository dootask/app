import { Check, ChevronRight, ListTodo, Pin, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';

import { Avatar, userAvatarColor } from '../../ui/Avatar';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import type { WebDialog, WebQuick, WebTodo, WebUser } from './message/types';

export const BARS_TEXTS = [
  '置顶人员', '你确定取消置顶吗？', '取消', '确定', '(*)条待办', '待办', '已读详情', '已读', '未读', '回应详情', '暂无', '加载失败',
] as const;

/** 名单、待办弹窗的列表最高多少（超出滚动） */
const LIST_MAX_HEIGHT = 420;

type UserMap = Record<number, WebUser>;

/**
 * 导航栏下方的置顶条与待办条
 */
export function DialogBars({ dialog, users, colors, onPressTop, onCancelTop, onPressTodos }: {
  dialog: WebDialog; users: UserMap; colors: Colors;
  onPressTop: (id: number) => void; onCancelTop: (id: number) => void; onPressTodos: () => void;
}) {
  const { top, todos } = dialog;
  return (
    <>
      {!!top && (
        <Pressable
          onPress={() => onPressTop(top.id)}
          style={({ pressed: down }) => [styles.bar, { borderTopColor: colors.separator }, down && { backgroundColor: colors.fillPressed }]}
        >
          <Icon icon={Pin} color={colors.primary} size={16} />
          <View style={styles.barText}>
            <Text style={[typography.footnote, { color: colors.text }]} numberOfLines={1}>
              {users[top.userid]?.nickname ? `${users[top.userid].nickname}: ` : ''}{top.text}
            </Text>
            {!!users[top.byUserid]?.nickname && (
              <Text style={[typography.caption, { color: colors.text3 }]} numberOfLines={1}>{t('置顶人员')} {users[top.byUserid].nickname}</Text>
            )}
          </View>
          <Pressable
            hitSlop={12}
            onPress={() => Alert.alert(t('你确定取消置顶吗？'), undefined, [
              { text: t('取消'), style: 'cancel' },
              { text: t('确定'), onPress: () => onCancelTop(top.id) },
            ])}
            style={({ pressed: down }) => down && styles.pressed}
          >
            <Icon icon={X} color={colors.text3} size={16} />
          </Pressable>
        </Pressable>
      )}
      {todos.length > 0 && (
        <Pressable
          onPress={onPressTodos}
          style={({ pressed: down }) => [styles.bar, { borderTopColor: colors.separator }, down && { backgroundColor: colors.fillPressed }]}
        >
          <Icon icon={ListTodo} color={colors.warning} size={16} />
          <Text style={[typography.footnote, styles.todoCount, { color: colors.text }]}>{t('(*)条待办', todos.length)}</Text>
          <Text style={[typography.footnote, styles.barText, { color: colors.text3 }]} numberOfLines={1}>{todos[0].text}</Text>
          <Icon icon={ChevronRight} color={colors.text3} size={16} />
        </Pressable>
      )}
    </>
  );
}

/**
 * 输入栏上方的快捷消息，键盘弹出时隐藏（让出消息区域）
 */
export function QuickBar({ quicks, colors, onPress }: { quicks: WebQuick[]; colors: Colors; onPress: (key: string) => void }) {
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  if (keyboardVisible) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{ backgroundColor: colors.surface }}
      contentContainerStyle={styles.quicks}
    >
      {quicks.map((item) => (
        <Pressable
          key={item.key}
          onPress={() => onPress(item.key)}
          style={({ pressed: down }) => [styles.quick, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
        >
          <Text style={[typography.footnote, { color: colors.text }]} numberOfLines={1}>{item.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/**
 * 待办弹窗：点一项跳到原文，右侧按钮完成；全部完成后自动关闭
 */
export function TodoSheet({ todos, colors, onDone, onJump, onClose }: {
  todos: WebTodo[]; colors: Colors;
  onDone: (id: number) => Promise<unknown>; onJump: (msgId: number) => void; onClose: () => void;
}) {
  const [doing, setDoing] = useState<number[]>([]);
  const empty = todos.length === 0;
  useEffect(() => {
    if (empty) onClose();
  }, [empty, onClose]);

  const done = (id: number) => {
    setDoing((list) => [...list, id]);
    onDone(id).catch((error: unknown) => {
      Alert.alert((error instanceof Error && error.message) || t('加载失败'));
    }).finally(() => setDoing((list) => list.filter((item) => item !== id)));
  };

  return (
    <BottomSheet title={t('待办')} onClose={onClose}>
      {({ close }) => (
        <ScrollView style={styles.list}>
          {todos.map((item) => (
            <Pressable
              key={item.id}
              onPress={() => {
                close();
                onJump(item.msgId);
              }}
              style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
            >
              <Icon icon={ListTodo} color={colors.warning} size={18} />
              <Text style={[typography.body, styles.barText, { color: colors.text }]} numberOfLines={2}>{item.text}</Text>
              <Pressable
                hitSlop={8}
                disabled={doing.includes(item.id)}
                onPress={() => done(item.id)}
                style={({ pressed: down }) => [styles.done, { borderColor: colors.primary }, down && styles.pressed]}
              >
                {doing.includes(item.id) ? <ActivityIndicator size="small" color={colors.primary} /> : <Icon icon={Check} color={colors.primary} size={16} />}
              </Pressable>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </BottomSheet>
  );
}

/**
 * 人员名单弹窗。多组时顶部分段切换（已读 / 未读），标签带人数
 */
export function UserListSheet({ title, load, colors, onPressUser, onClose }: {
  title: string; load: () => Promise<{ label: string; users: WebUser[] }[]>; colors: Colors;
  onPressUser: (userid: number) => void; onClose: () => void;
}) {
  const [groups, setGroups] = useState<{ label: string; users: WebUser[] }[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const loadRef = useRef(load);

  useEffect(() => {
    loadRef.current().then((result) => {
      setGroups(result);
      // 停在第一个有人的分段（如还没人读时直接看未读）
      setActive(Math.max(0, result.findIndex((group) => group.users.length > 0)));
    }).catch(() => setFailed(true));
  }, []);

  const list = groups?.[active]?.users;
  return (
    <BottomSheet title={title} onClose={onClose}>
      {({ close }) => (
        <View style={styles.sheetBody}>
          {!!groups && groups.length > 1 && (
            <View style={[styles.segments, { backgroundColor: colors.fill }]}>
              {groups.map((group, index) => (
                <Pressable
                  key={group.label}
                  onPress={() => setActive(index)}
                  style={[styles.segment, index === active && { backgroundColor: colors.surface }]}
                >
                  <Text style={[typography.footnote, { color: index === active ? colors.text : colors.text3 }]}>{group.label} ({group.users.length})</Text>
                </Pressable>
              ))}
            </View>
          )}
          {!groups && !failed && <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
          {failed && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>}
          {list?.length === 0 && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('暂无')}</Text>}
          {!!list?.length && (
            <ScrollView style={styles.list}>
              {list.map((user) => (
                <Pressable
                  key={user.userid}
                  onPress={() => {
                    close();
                    onPressUser(user.userid);
                  }}
                  style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
                >
                  <Avatar key={user.userimg} uri={user.userimg} name={user.nickname} color={userAvatarColor(user.userid)} size={32} />
                  <Text style={[typography.body, styles.barText, { color: colors.text }]} numberOfLines={1}>{user.nickname}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.page, paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth },
  barText: { flex: 1 },
  todoCount: { fontWeight: '600' },
  pressed: { opacity: pressed.iconOpacity },
  quicks: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  quick: { height: 32, paddingHorizontal: spacing.md, borderRadius: radius.pill, justifyContent: 'center' },
  list: { maxHeight: LIST_MAX_HEIGHT },
  sheetBody: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.page, paddingVertical: spacing.sm },
  done: { width: 32, height: 32, borderRadius: 16, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  segments: { flexDirection: 'row', marginHorizontal: spacing.page, padding: 2, borderRadius: radius.block },
  segment: { flex: 1, height: 32, borderRadius: radius.block - 2, alignItems: 'center', justifyContent: 'center' },
  placeholder: { paddingVertical: spacing.xxl, textAlign: 'center', alignSelf: 'center' },
});
