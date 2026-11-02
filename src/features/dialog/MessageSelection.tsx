import { Check, Forward, MessagesSquare, SquarePlus, Star, type LucideIcon } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { spacing, typography, type Colors } from '../../ui/tokens';
import type { ViewRef } from './parts';

export const SELECTION_TEXTS = ['已选(*)条', '最多选择(*)条消息', '取消', '转发', '合并转发', '收藏', '新任务'] as const;

/** 服务端一次最多转发的消息数 */
const MAX_SELECTED = 100;
const DRAG_ACTIVE = 8;

interface RowRect {
  id: number;
  top: number;
  bottom: number;
}

/**
 * 多选状态：点选、从勾选框拖动连续勾选。拖动时先量好屏幕上的行，并锁住列表滚动
 */
export function useMsgSelection(onEnter: () => void) {
  const [ids, setIds] = useState<number[] | null>(null);
  const idsRef = useRef(ids);
  useLayoutEffect(() => {
    idsRef.current = ids;
  }, [ids]);
  const rows = useRef(new Map<number, ViewRef>());
  const scrollLock = useSharedValue(false);
  const drag = useRef<{ anchor: number; base: number[]; adding: boolean; rects: RowRect[]; y: number | null } | null>(null);

  const enter = useCallback((id: number) => {
    onEnter();
    setIds([id]);
  }, [onEnter]);
  const exit = useCallback(() => setIds(null), []);

  // 返回键先退出多选
  const active = ids !== null;
  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setIds(null);
      return true;
    });
    return () => sub.remove();
  }, [active]);

  const toggle = useCallback((id: number) => {
    const current = idsRef.current ?? [];
    if (current.includes(id)) {
      setIds(current.filter((item) => item !== id));
    } else if (current.length >= MAX_SELECTED) {
      showToast({ message: t('最多选择(*)条消息', MAX_SELECTED) });
    } else {
      setIds([...current, id]);
    }
  }, []);

  const register = useCallback((id: number, view: ViewRef | null) => {
    if (view) rows.current.set(id, view);
    else rows.current.delete(id);
  }, []);

  /** 把从起点到手指所在行的这一段勾上（或取消） */
  const applyDrag = useCallback(() => {
    const state = drag.current;
    if (!state || state.y === null) return;
    const { rects, anchor, base, adding, y } = state;
    const to = rects.findIndex((rect) => y >= rect.top && y < rect.bottom);
    const from = rects.findIndex((rect) => rect.id === anchor);
    if (to < 0 || from < 0) return;
    const range = rects.slice(Math.min(from, to), Math.max(from, to) + 1).map((rect) => rect.id);
    if (!adding) {
      setIds(base.filter((id) => !range.includes(id)));
      return;
    }
    const added = range.filter((id) => !base.includes(id));
    const room = MAX_SELECTED - base.length;
    if (added.length > room) showToast({ message: t('最多选择(*)条消息', MAX_SELECTED) });
    setIds([...base, ...added.slice(0, room)]);
  }, []);

  const dragBegin = useCallback((anchor: number) => {
    const base = idsRef.current ?? [];
    const state = { anchor, base, adding: !base.includes(anchor), rects: [] as RowRect[], y: null as number | null };
    drag.current = state;
    scrollLock.set(true);
    Promise.all([...rows.current].map(([id, view]) => new Promise<RowRect>((resolve) => {
      view.measureInWindow((_x, top, _width, height) => resolve({ id, top, bottom: top + height }));
    }))).then((rects) => {
      state.rects = rects.sort((a, b) => a.top - b.top);
      applyDrag();
    }).catch(() => {});
  }, [applyDrag, scrollLock]);
  const dragMove = useCallback((y: number) => {
    if (!drag.current) return;
    drag.current.y = y;
    applyDrag();
  }, [applyDrag]);
  const dragEnd = useCallback(() => {
    drag.current = null;
    scrollLock.set(false);
  }, [scrollLock]);

  const frame = useMemo(() => ({ toggle, register, dragBegin, dragMove, dragEnd }), [toggle, register, dragBegin, dragMove, dragEnd]);
  return { ids, enter, exit, frame, scrollLock };
}

type FrameHandlers = ReturnType<typeof useMsgSelection>['frame'];

/**
 * 每条消息的外框：多选时左侧出勾选框，整行点按切换，消息本身不再响应触摸
 */
export function SelectFrame({ id, selecting, selected, colors, handlers, children }: {
  /** 可以选的消息 id；系统消息等不可选的为空 */
  id?: number;
  selecting: boolean;
  selected: boolean;
  colors: Colors;
  handlers: FrameHandlers;
  children: ReactNode;
}) {
  const { register, toggle } = handlers;
  const selectable = selecting && id !== undefined;
  return (
    <Pressable
      ref={(view) => {
        if (!selectable) return undefined;
        register(id, view);
        return () => register(id, null);
      }}
      disabled={!selectable}
      onPress={() => id !== undefined && toggle(id)}
      style={[styles.frame, selected && { backgroundColor: colors.rowHighlight }]}
    >
      {selecting && (id === undefined
        ? <View style={styles.checkCell} />
        : <SelectCheck id={id} selected={selected} colors={colors} handlers={handlers} />)}
      <View style={styles.content} pointerEvents={selecting ? 'none' : 'auto'}>{children}</View>
    </Pressable>
  );
}

function SelectCheck({ id, selected, colors, handlers }: { id: number; selected: boolean; colors: Colors; handlers: FrameHandlers }) {
  const { dragBegin, dragMove, dragEnd } = handlers;
  const pan = usePanGesture({
    activeOffsetY: [-DRAG_ACTIVE, DRAG_ACTIVE],
    onActivate: () => {
      'worklet';
      runOnJS(dragBegin)(id);
    },
    onUpdate: (event) => {
      'worklet';
      runOnJS(dragMove)(event.absoluteY);
    },
    onFinalize: () => {
      'worklet';
      runOnJS(dragEnd)();
    },
  });
  return (
    <GestureDetector gesture={pan}>
      <View style={styles.checkCell} collapsable={false}>
        <View style={[styles.check, { borderColor: selected ? colors.primary : colors.text4 }, selected && { backgroundColor: colors.primary }]}>
          {selected && <Icon icon={Check} color="#FFFFFF" size={14} />}
        </View>
      </View>
    </GestureDetector>
  );
}

/** 多选时顶替输入区的工具栏 */
export function SelectionBar({ count, canNewTask, colors, onForward, onMerge, onFavorite, onNewTask }: {
  count: number;
  /** 只有单选一条文本消息才能新建任务 */
  canNewTask: boolean;
  colors: Colors;
  onForward: () => void;
  onMerge: () => void;
  onFavorite: () => void;
  onNewTask: () => void;
}) {
  return (
    <View style={[styles.bar, { backgroundColor: colors.surface, borderTopColor: colors.separator }]}>
      <BarButton icon={Forward} label={t('转发')} disabled={count === 0} colors={colors} onPress={onForward} />
      <BarButton icon={MessagesSquare} label={t('合并转发')} disabled={count === 0} colors={colors} onPress={onMerge} />
      <BarButton icon={Star} label={t('收藏')} disabled={count === 0} colors={colors} onPress={onFavorite} />
      <BarButton icon={SquarePlus} label={t('新任务')} disabled={!canNewTask} colors={colors} onPress={onNewTask} />
    </View>
  );
}

function BarButton({ icon, label, disabled, colors, onPress }: { icon: LucideIcon; label: string; disabled: boolean; colors: Colors; onPress: () => void }) {
  const color = disabled ? colors.text4 : colors.text;
  return (
    <Pressable disabled={disabled} onPress={onPress} style={({ pressed: down }) => [styles.barButton, down && { backgroundColor: colors.fillPressed }]}>
      <Icon icon={icon} color={color} size={22} />
      <Text style={[typography.caption, { color }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  frame: { flexDirection: 'row' },
  content: { flex: 1, minWidth: 0 },
  checkCell: { width: 44, alignItems: 'center', justifyContent: 'center' },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  bar: { flexDirection: 'row', paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth },
  barButton: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 2 },
});
