
import { MEETING_SHEET_TEXTS, MeetingSheet } from '../features/dialog/MeetingSheet';
import { userApi } from '../features/user/api';
import { useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';
import { useCloseSelfWhenFocused } from '../ui/useCloseSelf';

/**
 * 网页的「加入会议」（加号菜单、应用页）：透明页上只有按频道 ID 加入的弹窗，下面仍是网页
 * 弹窗等加入结果：失败留着改 ID，成功时会议页已盖在本页上面，等会议页关掉或缩小、本页回到最上层再移除
 */
export default function MeetingJoinPage() {
  const colors = useColors();
  const closeSelf = useCloseSelfWhenFocused();
  useTranslations(MEETING_SHEET_TEXTS);

  return (
    <MeetingSheet
      join="byId"
      userId={0}
      users={{}}
      colors={colors}
      onStart={userApi.meetingJoin}
      onClose={closeSelf}
    />
  );
}
