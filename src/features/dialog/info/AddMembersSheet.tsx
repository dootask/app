import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { t } from '../../../ui/i18n';
import type { Colors } from '../../../ui/tokens';
import { USER_PICKER_TEXTS, UserPicker } from '../../user/UserPicker';
import { dialogInfoApi as api, type Member } from './api';

export const ADD_MEMBERS_TEXTS = [...USER_PICKER_TEXTS, '添加成员', '已在群中', '操作失败'] as const;

/** 一次最多邀请的人数（与网页一致） */
const MAX_ADD = 100;

/**
 * 群里加人：已在群里的人不可选，确定后邀请进群，成功才关
 */
export function AddMembersSheet({ dialogId, members, colors, onAdded, onClose }: {
  dialogId: number;
  members: Member[];
  colors: Colors;
  onAdded: () => void;
  onClose: () => void;
}) {
  const joined = Object.fromEntries(members.map((member) => [member.userid, t('已在群中')]));
  return (
    <UserPicker
      title={t('添加成员')}
      initial={[]}
      max={MAX_ADD}
      disabled={joined}
      colors={colors}
      onConfirm={(users) => api.addMembers(dialogId, users.map((user) => user.userid)).then(({ msg }) => {
        if (msg) showToast({ message: msg, type: 'success' });
        onAdded();
      }, (error: unknown) => {
        showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
        throw error;
      })}
      onClose={onClose}
    />
  );
}
