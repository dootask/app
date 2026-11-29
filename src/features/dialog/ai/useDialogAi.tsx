import * as Haptics from 'expo-haptics';
import { ClockFading, MessageCirclePlus, PencilLine, RotateCw } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import type { MenuItem } from '../../../ui/ActionSheet';
import { t } from '../../../ui/i18n';
import { showDialog } from '../../../ui/Dialog';
import { showInputSheet } from '../../../ui/InputSheet';
import type { Colors } from '../../../ui/tokens';
import { IconButton } from '../parts';
import type { WebDialog, WebMsg } from '../message/types';
import { STATUS_MENU_TEXTS, toastError as failed, useTaskStatusMenu } from '../../task/useTaskStatusMenu';
import { taskApi } from '../../task/api';
import { MODEL_MODE_TEXTS, showModelModeSheet } from '../../ai/ModelModeSheet';
import { AI_TEXTS, type AiActions } from './AiBody';
import { AiComposeSheet, COMPOSE_TEXTS } from './AiComposeSheet';
import { AiHistorySheet, HISTORY_TEXTS } from './AiHistorySheet';
import { dialogAi } from './api';

export const DIALOG_AI_TEXTS = [
  ...AI_TEXTS, ...HISTORY_TEXTS, ...COMPOSE_TEXTS, ...MODEL_MODE_TEXTS, ...STATUS_MENU_TEXTS, '确定要停止生成吗？', '停止', '取消', '创建成功',
  '部分任务创建失败，失败原因见各条提示', '任务创建失败，失败原因见各条提示', '重新生成', '编辑问题', '请输入内容',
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
export function useDialogAi({ session, dialog, colors, onReset }: {
  session: string;
  dialog: WebDialog | null;
  colors: Colors;
  onReset: () => void;
}) {
  const api = useMemo(() => dialogAi(session), [session]);
  const [sheet, setSheet] = useState<'history' | 'compose' | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  const creating = useRef(false);

  const { open: openStatusMenu } = useTaskStatusMenu(colors);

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
    cardRun: (msgId, cardId, action, params) => api.cardRun(msgId, cardId, action, params),
    toggleProactive: (key, enabled) => api.proactiveToggle(key, enabled),
    openTask: (taskId) => {
      taskApi.open(taskId).catch(failed);
    },
    taskStatus: openStatusMenu,
  }), [api, openStatusMenu]);

  /** 长按菜单里最后一轮的操作：回复上「重新生成」，文本提问上「编辑问题」（改完重新回答，图片保留） */
  const turnItems = useCallback((msg: WebMsg): MenuItem[] => {
    if (msg.regenerate) {
      return [{ key: 'regenerate', label: t('重新生成'), icon: RotateCw, onPress: () => api.regenerate(msg.id).catch(failed) }];
    }
    if (msg.question === undefined) return [];
    return [{
      key: 'editQuestion',
      label: t('编辑问题'),
      icon: PencilLine,
      onPress: () => showInputSheet({
        title: t('编辑问题'),
        value: msg.question,
        multiline: true,
        onOk: (value) => {
          const text = value.trim();
          if (!text) return Promise.reject(new Error(t('请输入内容')));
          return api.regenerate(msg.id, text);
        },
      }),
    }];
  }, [api]);

  const models = dialog?.ai?.models;
  const mode = dialog?.ai?.mode;
  const modelLabel = models?.list.find((item) => item.value === models.current)?.label ?? models?.current;
  const name = dialog?.name ?? '';
  const onPressModel = useMemo(() => {
    if (!models || models.list.length === 0) return undefined;
    // 同一来源排在一起，来源名作组标题，选项只写模型名
    const groups = new Map<string, typeof models.list>();
    for (const item of models.list) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
    return () => showModelModeSheet({
      groups: [...groups].map(([label, list]) => ({ label, options: list.map((item) => ({ id: item.value, label: item.label })) })),
      model: models.current,
      onModel: (id) => api.setModel(id).catch(failed),
      mode,
      onMode: (value) => api.setMode(value).catch(failed),
      name,
    });
  }, [models, mode, name, api]);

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
      <IconButton icon={ClockFading} color={colors.text} size={22} dot={dialog.ai.historyUnread ? colors.danger : undefined} onPress={() => setSheet('history')} />
      <IconButton icon={MessageCirclePlus} color={colors.text} size={22} onPress={createSession} />
    </>
  ) : undefined;

  const renderSheet = (target: ComposeTarget) => {
    if (sheet === 'history') return <AiHistorySheet api={api} colors={colors} onOpened={onReset} onClose={closeSheet} />;
    if (sheet === 'compose') {
      return <AiComposeSheet api={api} colors={colors} getDraft={target.getDraft} replyId={target.replyId} onApply={target.apply} onClose={closeSheet} />;
    }
    return null;
  };

  const openCompose = useMemo(() => (dialog?.aiCompose ? () => setSheet('compose') : undefined), [dialog?.aiCompose]);

  return {
    actions,
    turnItems,
    /** 顶栏副标题：当前模型和权限（点开切换） */
    modelLabel,
    mode: mode?.current,
    onPressModel,
    headerRight,
    /** 输入区 AI 生成；不可用时为 undefined */
    openCompose,
    renderSheet,
  };
}
