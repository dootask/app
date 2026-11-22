import * as Haptics from 'expo-haptics';
import { Circle, CircleCheck } from 'lucide-react-native';
import { useCallback } from 'react';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showActionSheet, type MenuItem } from '../../ui/ActionSheet';
import { t } from '../../ui/i18n';
import type { Colors } from '../../ui/tokens';
import { flowColor, taskApi, type Msg } from './api';

export const STATUS_MENU_TEXTS = ['完成', '标记未完成', '操作失败'] as const;

/** 状态还没查回来时占位的转圈行 */
export const STATUS_LOADING: MenuItem = { key: 'status', label: '', loading: true };

export type StatusMenu = Awaited<ReturnType<typeof taskApi.statusMenu>>;

export function toastError(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

export function toastMsg({ msg }: Msg) {
  if (msg) showToast({ message: msg, type: 'success' });
}

/**
 * 任务状态（任务页的状态行、更多菜单、完成圈，AI 回复里的任务卡片共用），用底部操作面板：
 * 有工作流时列出可流转的状态（状态名画成标签，当前状态左侧为勾选圈），否则为完成 / 标记未完成；
 * 接口要求选结束（或开始）状态时再开一个面板让用户选
 */
export function useTaskStatusMenu(colors: Colors) {
  const setStatus = useCallback((taskId: number, params: { flowItemId?: number; complete?: boolean }) => {
    taskApi.setStatus(taskId, params).then((res) => {
      if (!('choose' in res)) {
        toastMsg(res);
        return;
      }
      showActionSheet({
        groups: [res.choose.map((item) => ({
          key: String(item.id),
          label: item.name,
          tag: flowColor(item.color, item.status, colors),
          onPress: () => {
            taskApi.setStatus(taskId, { flowItemId: item.id, complete: item.status === 'end' })
              .then((done) => 'msg' in done && toastMsg(done), toastError);
          },
        }))],
      });
    }).catch(toastError);
  }, [colors]);

  /** 状态菜单项（更多菜单的第一组也用它） */
  const items = useCallback((taskId: number, menu: StatusMenu): MenuItem[] => (
    'flow' in menu
      ? menu.flow.map((item) => ({
        key: String(item.id),
        label: item.name,
        // 同网页：左侧圆圈（当前状态为勾选圈），状态名画成标签
        icon: item.id === menu.current ? CircleCheck : Circle,
        iconColor: item.id === menu.current ? colors.primary : colors.text4,
        iconSize: 22,
        tag: flowColor(item.color, item.status, colors),
        onPress: () => {
          if (item.id !== menu.current) setStatus(taskId, { flowItemId: item.id });
        },
      }))
      : [{
        key: 'complete',
        label: t(menu.complete ? '标记未完成' : '完成'),
        icon: menu.complete ? Circle : CircleCheck,
        onPress: () => setStatus(taskId, { complete: !menu.complete }),
      }]
  ), [colors, setStatus]);

  /** 状态面板：先弹出转圈，状态查回来再填上 */
  const open = useCallback((taskId: number) => {
    const sheet = showActionSheet({ groups: [[STATUS_LOADING]] });
    taskApi.statusMenu(taskId).then((menu) => sheet.update({ groups: [items(taskId, menu)] }), (error: unknown) => {
      sheet.close();
      toastError(error);
    });
  }, [items]);

  /** 完成圈：有工作流时弹出状态面板（同状态行），否则直接切换完成 */
  const check = useCallback((target: { id: number; completeAt: number; flow: unknown }) => {
    if (target.flow) {
      open(target.id);
      return;
    }
    Haptics.selectionAsync().catch(() => {});
    setStatus(target.id, { complete: !target.completeAt });
  }, [open, setStatus]);

  return { open, check, items };
}
