import { useLocalSearchParams } from 'expo-router';

import { BotPromptScreen } from '../features/dialog/info/BotPromptScreen';

/**
 * 修改 AI 机器人提示词，由 AI 单聊的会话信息页进入
 */
export default function BotPromptPage() {
  const { dialogId } = useLocalSearchParams<{ dialogId: string }>();
  return <BotPromptScreen dialogId={Number(dialogId) || 0} />;
}
