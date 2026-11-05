import * as Haptics from 'expo-haptics';
import { Circle, CircleCheck } from 'lucide-react-native';
import { useCallback } from 'react';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { t } from '../../ui/i18n';
import { spacing, type Colors } from '../../ui/tokens';
import type { MenuItem, MenuRequest } from '../dialog/ActionMenu';
import { flowColor, taskApi, type FlowItem, type Msg } from './api';

export const STATUS_MENU_TEXTS = ['完成', '标记未完成', '操作失败'] as const;

export function toastError(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

export function toastMsg({ msg }: Msg) {
  if (msg) showToast({ message: msg, type: 'success' });
}

/**
 * 任务状态菜单（任务页的状态、AI 回复里的任务卡片共用）与完成圈：菜单贴着按钮左对齐弹出，
 * 有工作流时列出可流转的状态，否则为完成 / 标记未完成；有多个结束（或开始）状态时再弹一次让用户选
 */
export function useTaskStatusMenu(colors: Colors, openMenu: (request: MenuRequest) => void) {
  const show = useCallback((anchor: MenuRequest['anchor'], items: MenuItem[]) => {
    Haptics.selectionAsync().catch(() => {});
    openMenu({ anchor, align: 'left', inset: Math.max(spacing.sm, anchor.x), groups: [items] });
  }, [openMenu]);

  const setStatus = useCallback((taskId: number, params: { flowItemId?: number; complete?: boolean }, anchor: MenuRequest['anchor']) => {
    taskApi.setStatus(taskId, params).then((res) => {
      if (!('choose' in res)) {
        toastMsg(res);
        return;
      }
      show(anchor, res.choose.map((item) => ({
        key: String(item.id),
        label: item.name,
        dot: flowColor(item.color, item.status, colors),
        onPress: () => {
          taskApi.setStatus(taskId, { flowItemId: item.id, complete: item.status === 'end' })
            .then((done) => 'msg' in done && toastMsg(done), toastError);
        },
      })));
    }).catch(toastError);
  }, [show, colors]);

  const open = useCallback((taskId: number, anchor: MenuRequest['anchor']) => {
    taskApi.statusMenu(taskId).then((menu) => {
      const items: MenuItem[] = 'flow' in menu
        ? menu.flow.map((item: FlowItem) => ({
          key: String(item.id),
          label: item.name,
          dot: flowColor(item.color, item.status, colors),
          checked: item.id === menu.current,
          onPress: () => {
            if (item.id !== menu.current) setStatus(taskId, { flowItemId: item.id }, anchor);
          },
        }))
        : [{
          key: 'complete',
          label: t(menu.complete ? '标记未完成' : '完成'),
          icon: menu.complete ? Circle : CircleCheck,
          onPress: () => setStatus(taskId, { complete: !menu.complete }, anchor),
        }];
      show(anchor, items);
    }).catch(toastError);
  }, [show, setStatus, colors]);

  /** 完成圈：有工作流时弹出状态菜单（同状态行），否则直接切换完成 */
  const check = useCallback((target: { id: number; completeAt: number; flow: unknown }, anchor: MenuRequest['anchor']) => {
    if (target.flow) {
      open(target.id, anchor);
      return;
    }
    Haptics.selectionAsync().catch(() => {});
    setStatus(target.id, { complete: !target.completeAt }, anchor);
  }, [open, setStatus]);

  return { open, check };
}
