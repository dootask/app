import { useLocalSearchParams } from 'expo-router';

import { DialogMediaScreen } from '../features/dialog/info/DialogMediaScreen';
import type { MediaType } from '../features/dialog/info/api';

/**
 * 聊天内容（图片、文件、链接、标注、事项），由会话信息页进入
 */
export default function DialogMediaPage() {
  const { dialogId, types } = useLocalSearchParams<{ dialogId: string; types: string }>();
  return <DialogMediaScreen dialogId={Number(dialogId) || 0} types={(types || '').split(',').filter(Boolean) as MediaType[]} />;
}
