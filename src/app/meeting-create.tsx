import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import { showToast } from '../bridge/modules/eeui/ToastHost';
import { MEETING_SHEET_TEXTS, MeetingSheet, type MeetingStart } from '../features/dialog/MeetingSheet';
import type { WebUser } from '../features/dialog/message/types';
import { userApi } from '../features/user/api';
import { useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';

/**
 * 网页的「发起会议」（通讯录长按、加号菜单、应用页）：透明页上只有新会议弹窗，下面仍是网页
 * self 为自己，userids 为默认邀请的人（逗号分隔，不含自己）；成员信息取到后再弹出。
 * 会议等弹窗滑出、退出本页之后再开始，免得退出本页时把刚打开的会议页带走；开始失败时提示
 */
export default function MeetingCreatePage() {
  const colors = useColors();
  useTranslations(MEETING_SHEET_TEXTS);
  const params = useLocalSearchParams<{ self?: string; userids?: string }>();
  const [userId] = useState(() => Number(params.self) || 0);
  const [ids] = useState(() => [userId, ...(params.userids ?? '').split(',').map(Number).filter((id) => id > 0 && id !== userId)]);
  const [users, setUsers] = useState<Record<number, WebUser> | null>(null);
  const pending = useRef<MeetingStart | null>(null);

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
      onStart={(start) => {
        pending.current = start;
        return Promise.resolve();
      }}
      onClose={() => {
        router.back();
        const start = pending.current;
        if (start) {
          userApi.meetingStart(start).catch((error: unknown) => {
            showToast({ message: error instanceof Error ? error.message : String(error), type: 'error' });
          });
        }
      }}
    />
  );
}
