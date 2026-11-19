import { useLocalSearchParams } from 'expo-router';

import { AssistantScreen } from '../features/ai/AssistantScreen';

/**
 * AI 助手整页：网页的 ai.open 经 shellOpenNative('aiAssistant', {conversationId?}) 打开；
 * 全局浮动按钮在会话页、任务详情页打开时带 dialogId / taskId，在二级网页页面上打开时带那个页面的当前地址 url
 */
export default function AiAssistantPage() {
  const { conversationId, dialogId, taskId, url } = useLocalSearchParams<{ conversationId?: string; dialogId?: string; taskId?: string; url?: string }>();
  return <AssistantScreen conversationId={Number(conversationId) || 0} dialogId={Number(dialogId) || 0} taskId={Number(taskId) || 0} url={url ?? ''} />;
}
