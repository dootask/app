import { useLocalSearchParams } from 'expo-router';

import { DialogInfoScreen } from '../features/dialog/info/DialogInfoScreen';

/**
 * 会话信息页，由会话页点标题或右上角进入
 */
export default function DialogInfoPage() {
  const { dialogId } = useLocalSearchParams<{ dialogId: string }>();
  return <DialogInfoScreen dialogId={Number(dialogId) || 0} />;
}
