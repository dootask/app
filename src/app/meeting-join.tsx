import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { MEETING_SHEET_TEXTS, MeetingSheet } from '../features/dialog/MeetingSheet';
import { userApi } from '../features/user/api';
import { useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';
import { useCloseSelfWhenFocused } from '../ui/useCloseSelf';

/**
 * 网页的「加入会议」（加号菜单、应用页、会议链接）：透明页上只有加入会议弹窗，下面仍是网页
 * meetingid 为会议链接带来的频道 ID（只读），没有时在弹窗里填
 * 弹窗等加入结果：失败留着改 ID，成功时会议页已盖在本页上面，等会议页关掉或缩小、本页回到最上层再移除
 */
export default function MeetingJoinPage() {
  const colors = useColors();
  const closeSelf = useCloseSelfWhenFocused();
  useTranslations(MEETING_SHEET_TEXTS);
  const params = useLocalSearchParams<{ meetingid?: string }>();
  const [meetingId] = useState(() => params.meetingid?.trim() ?? '');

  return (
    <MeetingSheet
      join={meetingId ? { meetingId } : 'byId'}
      userId={0}
      users={{}}
      colors={colors}
      onStart={userApi.meetingJoin}
      onClose={closeSelf}
    />
  );
}
