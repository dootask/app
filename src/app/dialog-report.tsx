import { useLocalSearchParams } from 'expo-router';

import { DialogReportScreen } from '../features/dialog/info/DialogReportScreen';

/**
 * 举报投诉，由会话信息页进入
 */
export default function DialogReportPage() {
  const { dialogId } = useLocalSearchParams<{ dialogId: string }>();
  return <DialogReportScreen dialogId={Number(dialogId) || 0} />;
}
