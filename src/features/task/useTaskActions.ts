import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Archive, ArchiveRestore, Copy, FolderInput, Palette, Send, Star, StarOff, Trash2 } from 'lucide-react-native';
import { useCallback, useState } from 'react';

import { t } from '../../ui/i18n';
import { spacing } from '../../ui/tokens';
import type { MenuItem, MenuRequest, Rect } from '../dialog/ActionMenu';
import { taskApi } from './api';
import { confirmDialog } from '../../ui/Dialog';
import { toastFailure } from './confirm';
import { toastError, toastMsg } from './useTaskStatusMenu';
import type { TaskColor, WebTask } from './useTaskSession';

export const ACTION_TEXTS = [
  '收藏', '取消收藏', '颜色', '发送', '移动', '复制', '归档', '还原归档', '删除', '归档任务', '还原归档任务', '删除任务',
  '你确定要归档任务【(*)】吗？', '你确定要还原归档任务【(*)】吗？', '你确定要删除任务【(*)】吗？',
] as const;

/** 更多菜单打开的弹窗：发送到会话、移动、复制 */
export type TaskActionSheet = 'send' | 'move' | 'copy';

/**
 * 任务级操作：改名、归档 / 还原、删除（删除后退出本页）与导航栏的更多菜单
 */
export function useTaskActions(task: WebTask | null, colorList: TaskColor[], openMenu: (request: MenuRequest) => void) {
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<TaskActionSheet | null>(null);
  const id = task?.id ?? 0;
  const name = task?.name ?? '';
  const archived = (task?.archivedAt ?? 0) > 0;

  const run = useCallback((call: () => Promise<{ msg: string }>, after?: () => void) => {
    setBusy(true);
    return call()
      .then((res) => {
        toastMsg(res);
        after?.();
      }, toastFailure)
      .finally(() => setBusy(false));
  }, []);

  const rename = useCallback((next: string) => {
    taskApi.update(id, { name: next }).then(toastMsg, toastError);
  }, [id]);

  const toggleArchive = useCallback(() => {
    confirmDialog({
      title: t(archived ? '还原归档任务' : '归档任务'),
      message: t(archived ? '你确定要还原归档任务【(*)】吗？' : '你确定要归档任务【(*)】吗？', name),
      okStyle: archived ? undefined : 'warning',
    }).then(() => run(() => taskApi.archive(id, archived)), () => {});
  }, [id, name, archived, run]);

  const remove = useCallback(() => {
    confirmDialog({ title: t('删除任务'), message: t('你确定要删除任务【(*)】吗？', name), okText: t('删除'), okStyle: 'destructive' })
      .then(() => run(() => taskApi.remove(id), () => router.back()), () => {});
  }, [id, name, run]);

  const menu = useCallback((anchor: Rect, groups: MenuItem[][]) => {
    Haptics.selectionAsync().catch(() => {});
    openMenu({ anchor, align: 'right', inset: spacing.sm, groups });
  }, [openMenu]);

  const pickColor = useCallback((anchor: Rect) => {
    menu(anchor, [colorList.map((item) => ({
      key: item.value || 'default',
      label: item.name,
      dot: item.swatch,
      checked: item.value === (task?.color ?? ''),
      onPress: () => {
        if (item.value !== task?.color) taskApi.update(id, { color: item.value }).then(toastMsg, toastError);
      },
    }))]);
  }, [menu, colorList, task?.color, id]);

  // 色盘图标用任务当前的颜色，默认颜色时保持普通图标色
  const color = task?.color ? colorList.find((item) => item.value === task.color)?.swatch : undefined;

  /** 更多菜单：先查收藏状态再弹出 */
  const more = useCallback((anchor: Rect) => {
    taskApi.favorited(id).catch(() => false).then((favorited) => menu(anchor, [
      [
        {
          key: 'favorite',
          label: t(favorited ? '取消收藏' : '收藏'),
          icon: favorited ? StarOff : Star,
          onPress: () => {
            taskApi.favorite(id).then(toastMsg, toastError);
          },
        },
        { key: 'color', label: t('颜色'), icon: Palette, iconColor: color, onPress: () => pickColor(anchor) },
      ],
      [
        { key: 'send', label: t('发送'), icon: Send, onPress: () => setSheet('send') },
        { key: 'move', label: t('移动'), icon: FolderInput, onPress: () => setSheet('move') },
        { key: 'copy', label: t('复制'), icon: Copy, onPress: () => setSheet('copy') },
      ],
      [
        { key: 'archive', label: t(archived ? '还原归档' : '归档'), icon: archived ? ArchiveRestore : Archive, onPress: toggleArchive },
        { key: 'remove', label: t('删除'), icon: Trash2, danger: true, onPress: remove },
      ],
    ]));
  }, [id, menu, pickColor, color, archived, toggleArchive, remove]);

  const closeSheet = useCallback(() => setSheet(null), []);

  return { busy, run, rename, toggleArchive, remove, more, sheet, closeSheet };
}
