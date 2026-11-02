import { useLocalSearchParams } from 'expo-router';

import { MergeDetailScreen } from '../features/dialog/MergeDetailScreen';

/**
 * 合并转发详情，由会话里的合并转发消息进入
 */
export default function DialogMergePage() {
  const { id, title } = useLocalSearchParams<{ id: string; title: string }>();
  return <MergeDetailScreen id={Number(id) || 0} title={title || ''} />;
}
