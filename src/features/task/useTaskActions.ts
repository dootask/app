import { router } from 'expo-router';
import { Archive, ArchiveRestore, Copy, FolderInput, Forward, Star, Trash2 } from 'lucide-react-native';
import { useCallback, useState } from 'react';

import { showActionSheet, type MenuItem } from '../../ui/ActionSheet';
import { t } from '../../ui/i18n';
import { useColors } from '../../ui/tokens';
import { taskApi } from './api';
import { confirmDialog } from '../../ui/Dialog';
import { toastFailure } from './confirm';
import { STATUS_LOADING, toastError, toastMsg, type StatusMenu } from './useTaskStatusMenu';
import type { TaskColor, WebTask } from './useTaskSession';

export const ACTION_TEXTS = [
  '收藏', '取消收藏', '发送', '移动', '复制', '归档', '还原归档', '删除', '归档任务', '还原归档任务', '删除任务',
  '你确定要归档任务【(*)】吗？', '你确定要还原归档任务【(*)】吗？', '你确定要删除任务【(*)】吗？',
] as const;

/** 更多菜单打开的弹窗：发送到会话、移动、复制 */
export type TaskActionSheet = 'send' | 'move' | 'copy';

/**
 * 任务级操作：改名、归档 / 还原、删除（删除后退出本页）与导航栏的更多菜单
 * statusItems 给出更多菜单第一组的状态项（useTaskStatusMenu().items）
 */
export function useTaskActions(
  task: WebTask | null,
  colorList: TaskColor[],
  statusItems: (taskId: number, menu: StatusMenu) => MenuItem[],
) {
  const colors = useColors();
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

  /**
   * 更多菜单（同网页任务操作菜单）：状态 / 收藏、发送、归档、移动、复制、删除 / 颜色，面板限高、超出滚动
   * 先弹出，收藏状态和工作流并行查，查回来再刷新；状态没回来时第一组转圈
   */
  const more = useCallback(() => {
    let status: MenuItem[] = [STATUS_LOADING];
    let favorited = false;
    const groups = (): MenuItem[][] => [
      status,
      [
        {
          key: 'favorite',
          label: t(favorited ? '取消收藏' : '收藏'),
          // 同网页：星标始终实心，收藏后为黄色
          icon: Star,
          iconFilled: true,
          iconSize: 18,
          iconColor: favorited ? colors.warning : colors.text4,
          onPress: () => {
            taskApi.favorite(id).then(toastMsg, toastError);
          },
        },
        { key: 'send', label: t('发送'), icon: Forward, onPress: () => setSheet('send') },
        { key: 'archive', label: t(archived ? '还原归档' : '归档'), icon: archived ? ArchiveRestore : Archive, onPress: toggleArchive },
        { key: 'move', label: t('移动'), icon: FolderInput, onPress: () => setSheet('move') },
        { key: 'copy', label: t('复制'), icon: Copy, onPress: () => setSheet('copy') },
        { key: 'remove', label: t('删除'), icon: Trash2, danger: true, onPress: remove },
      ],
      colorList.map((item) => ({
        key: `color:${item.value}`,
        label: item.name,
        dot: item.swatch,
        checked: item.value === (task?.color ?? ''),
        onPress: () => {
          if (item.value !== task?.color) taskApi.update(id, { color: item.value }).then(toastMsg, toastError);
        },
      })),
    ].filter((group) => group.length > 0);
    const sheet = showActionSheet({ groups: groups() });
    taskApi.favorited(id).then((value) => {
      favorited = value;
      sheet.update({ groups: groups() });
    }, () => {});
    taskApi.statusMenu(id).then((menu) => {
      status = statusItems(id, menu);
      sheet.update({ groups: groups() });
    }, (error: unknown) => {
      status = [];
      sheet.update({ groups: groups() });
      toastError(error);
    });
  }, [id, archived, toggleArchive, remove, colorList, task?.color, statusItems, colors]);

  const closeSheet = useCallback(() => setSheet(null), []);

  return { busy, run, rename, toggleArchive, remove, more, sheet, closeSheet };
}
