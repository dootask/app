import { useLocalSearchParams } from 'expo-router';

import { DialogScreen } from '../features/dialog/DialogScreen';

/**
 * 原生会话页，由网页 openDialog 经壳协议 shellOpenNative('dialog', {dialogId}) 打开
 */
export default function DialogPage() {
  const { dialogId } = useLocalSearchParams<{ dialogId: string }>();
  return <DialogScreen key={dialogId} dialogId={Number(dialogId) || 0} />;
}
