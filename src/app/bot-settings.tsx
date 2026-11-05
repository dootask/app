import { useLocalSearchParams } from 'expo-router';

import { BotSettingsScreen } from '../features/dialog/info/BotSettingsScreen';

/**
 * 机器人设置（资料、AI 提示词），由机器人单聊的会话信息页进入
 */
export default function BotSettingsPage() {
  const { dialogId } = useLocalSearchParams<{ dialogId: string }>();
  return <BotSettingsScreen dialogId={Number(dialogId) || 0} />;
}
