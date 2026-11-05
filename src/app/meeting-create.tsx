import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { MEETING_SHEET_TEXTS, MeetingSheet } from '../features/dialog/MeetingSheet';
import type { WebUser } from '../features/dialog/message/types';
import { userApi } from '../features/user/api';
import { useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';
import { useCloseSelfWhenFocused } from '../ui/useCloseSelf';

/**
 * 网页的「发起会议」（通讯录长按、加号菜单、应用页）：透明页上只有新会议弹窗，下面仍是网页
 * self 为自己，userids 为默认邀请的人（逗号分隔，不含自己）；成员信息取到后再弹出。
 * 弹窗等开始结果：失败留着弹窗，成功时会议页已盖在本页上面，等会议页关掉或缩小、本页回到最上层再移除
 */
export default function MeetingCreatePage() {
  const colors = useColors();
  const closeSelf = useCloseSelfWhenFocused();
  useTranslations(MEETING_SHEET_TEXTS);
  const params = useLocalSearchParams<{ self?: string; userids?: string }>();
  const [userId] = useState(() => Number(params.self) || 0);
  const [ids] = useState(() => [userId, ...(params.userids ?? '').split(',').map(Number).filter((id) => id > 0 && id !== userId)]);
  const [users, setUsers] = useState<Record<number, WebUser> | null>(null);

  useEffect(() => {
    let stale = false;
    userApi.basics(ids).then(
      (list) => !stale && setUsers(Object.fromEntries(list.map((user) => [user.userid, user]))),
      () => !stale && setUsers({}),
    );
    return () => {
      stale = true;
    };
  }, [ids]);

  if (!users) return null;
  return (
    <MeetingSheet
      userId={userId}
      users={users}
      // 取不到信息的人不邀请（自己总在）
      invite={ids.filter((id) => id === userId || users[id])}
      colors={colors}
      onStart={userApi.meetingStart}
      onClose={closeSelf}
    />
  );
}
