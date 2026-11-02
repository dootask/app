import { useLocalSearchParams } from 'expo-router';

import { BotEditScreen } from '../features/dialog/info/BotEditScreen';

/**
 * 修改机器人资料，由机器人单聊的会话信息页进入
 */
export default function BotEditPage() {
  const { dialogId } = useLocalSearchParams<{ dialogId: string }>();
  return <BotEditScreen dialogId={Number(dialogId) || 0} />;
}
