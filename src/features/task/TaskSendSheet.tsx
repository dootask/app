import { FORWARD_TEXTS, ForwardSheet } from '../dialog/ForwardSheet';
import { t } from '../../ui/i18n';
import type { Colors } from '../../ui/tokens';
import { taskApi } from './api';
import { toastMsg } from './useTaskStatusMenu';

export const SEND_TEXTS = ['发送任务', '确认发送', '发送', ...FORWARD_TEXTS] as const;

/** 发送任务：选会话或成员，可附留言（任务页「更多」、网页任务长按菜单共用） */
export function TaskSendSheet({ taskId, colors, onClose }: { taskId: number; colors: Colors; onClose: () => void }) {
  return (
    <ForwardSheet
      title={t('发送任务')}
      confirmTitle={t('确认发送')}
      action={t('发送')}
      sourceOption={false}
      colors={colors}
      onSubmit={({ targets, message, aiNew, aiUserids }) => taskApi.send(taskId, { targets, message, aiNew, aiUserids }).then(toastMsg)}
      onClose={onClose}
    />
  );
}
