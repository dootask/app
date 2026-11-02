import { useLocalSearchParams } from 'expo-router';

import { LongTextScreen } from '../features/dialog/LongTextScreen';

/**
 * 长文全屏阅读，由会话或合并转发里的长文消息进入
 */
export default function DialogLongPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <LongTextScreen id={Number(id) || 0} />;
}
