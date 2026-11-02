import { useLocalSearchParams } from 'expo-router';

import { DialogSearchScreen } from '../features/dialog/info/DialogSearchScreen';

/**
 * 会话内搜索，由会话信息页进入
 */
export default function DialogSearchPage() {
  const { dialogId } = useLocalSearchParams<{ dialogId: string }>();
  return <DialogSearchScreen dialogId={Number(dialogId) || 0} />;
}
