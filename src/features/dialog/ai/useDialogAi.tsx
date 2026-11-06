import * as Haptics from 'expo-haptics';
import { ClockFading, MessageCirclePlus } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';

import { measureInWindow } from '../../../../packages/chat-ui/src';
import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { t } from '../../../ui/i18n';
import { showDialog } from '../../../ui/Dialog';
import { spacing, type Colors } from '../../../ui/tokens';
import type { MenuItem, MenuRequest } from '../ActionMenu';
import { IconButton, type ViewRef } from '../parts';
import type { WebDialog } from '../message/types';
import { STATUS_MENU_TEXTS, toastError as failed, useTaskStatusMenu } from '../../task/useTaskStatusMenu';
import { taskApi } from '../../task/api';
import { AI_TEXTS, type AiActions } from './AiBody';
import { AiComposeSheet, COMPOSE_TEXTS } from './AiComposeSheet';
import { AiHistorySheet, HISTORY_TEXTS } from './AiHistorySheet';
import { dialogAi } from './api';

export const DIALOG_AI_TEXTS = [
  ...AI_TEXTS, ...HISTORY_TEXTS, ...COMPOSE_TEXTS, ...STATUS_MENU_TEXTS, '确定要停止生成吗？', '停止', '取消', '创建成功',
  '部分任务创建失败，失败原因见各条提示', '任务创建失败，失败原因见各条提示',
] as const;

/** 输入区 AI 生成要用的输入栏内容，生成结果替换输入栏 */
export interface ComposeTarget {
  getDraft: () => string;
  replyId?: number;
  apply: (text: string) => void;
}

/**
 * 会话页的 AI 部分：AI 回复里的操作、任务状态菜单、顶栏的模型切换与会话按钮、历史会话与 AI 生成弹窗
 * onReset：切换或新建了 AI 会话，网页已换成新会话的消息
 */
export function useDialogAi({ session, dialog, colors, openMenu, onReset }: {
  session: string;
  dialog: WebDialog | null;
  colors: Colors;
  openMenu: (request: MenuRequest) => void;
  onReset: () => void;
}) {
  const api = useMemo(() => dialogAi(session), [session]);
  const [sheet, setSheet] = useState<'history' | 'compose' | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  const creating = useRef(false);

  /** 贴着按钮弹出：默认左缘与按钮对齐 */
  const anchorMenu = useCallback((anchor: MenuRequest['anchor'], items: MenuItem[], align: MenuRequest['align'] = 'left') => {
    Haptics.selectionAsync().catch(() => {});
    openMenu({ anchor, align, inset: Math.max(spacing.sm, anchor.x), groups: [items] });
  }, [openMenu]);

  const { open: openStatusMenu } = useTaskStatusMenu(colors, openMenu);

  const actions = useMemo<AiActions>(() => ({
    stop: (msgId) => {
      showDialog({ title: t('确定要停止生成吗？'), buttons: [
        { text: t('取消'), style: 'cancel' },
        { text: t('停止'), style: 'destructive', onPress: () => api.cancel(msgId).catch(failed) },
      ] });
    },
    resume: (msgId, confirmId, approved) => api.resume(msgId, confirmId, approved).catch(failed),
    dismissCard: (msgId, cardId) => api.cardAction(msgId, cardId, 'dismiss').catch(failed),
    batchCreate: (msgId, cardId, rows) => api.batchCreate(msgId, cardId, rows).then(({ created, errors }) => {
      const failures = Object.keys(errors).length;
      if (failures === 0) showToast({ message: t('创建成功'), type: 'success' });
      else showToast({ message: t(created > 0 ? '部分任务创建失败，失败原因见各条提示' : '任务创建失败，失败原因见各条提示'), type: 'error' });
      return errors;
    }, (error: unknown) => {
      failed(error);
      throw error;
    }),
    openTask: (taskId) => {
      taskApi.open(taskId).catch(failed);
    },
    taskStatus: (taskId, view) => {
      measureInWindow(view).then((anchor) => openStatusMenu(taskId, anchor)).catch(() => {});
    },
  }), [api, openStatusMenu]);

  const models = dialog?.ai?.models;
  const modelLabel = models?.list.find((item) => item.value === models.current)?.label ?? models?.current;
  const onPressModel = useMemo(() => {
    if (!models || models.list.length === 0) return undefined;
    return (view: ViewRef) => {
      measureInWindow(view).then((anchor) => {
        anchorMenu(anchor, models.list.map((item) => ({
          key: item.value,
          label: item.label,
          checked: item.value === models.current,
          onPress: () => {
            if (item.value !== models.current) api.setModel(item.value).catch(failed);
          },
        })), 'center');
      }).catch(() => {});
    };
  }, [models, anchorMenu, api]);

  const createSession = useCallback(() => {
    if (creating.current) return;
    creating.current = true;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    api.sessionCreate().then(onReset, failed).finally(() => {
      creating.current = false;
    });
  }, [api, onReset]);

  const headerRight: ReactNode = dialog?.ai?.sessions ? (
    <>
      {/* 历史：时钟；新会话：气泡加号 */}
      <IconButton icon={ClockFading} color={colors.text} size={22} onPress={() => setSheet('history')} />
      <IconButton icon={MessageCirclePlus} color={colors.text} size={22} onPress={createSession} />
    </>
  ) : undefined;

  const renderSheet = (target: ComposeTarget) => {
    if (sheet === 'history') return <AiHistorySheet api={api} colors={colors} onOpened={onReset} onClose={closeSheet} />;
    if (sheet === 'compose') {
      return <AiComposeSheet api={api} colors={colors} getDraft={target.getDraft} replyId={target.replyId} onApply={target.apply} openMenu={openMenu} onClose={closeSheet} />;
    }
    return null;
  };

  const openCompose = useMemo(() => (dialog?.aiCompose ? () => setSheet('compose') : undefined), [dialog?.aiCompose]);

  return {
    actions,
    /** 顶栏副标题：当前模型（点开切换） */
    modelLabel,
    onPressModel,
    headerRight,
    /** 输入区 AI 生成；不可用时为 undefined */
    openCompose,
    renderSheet,
  };
}
