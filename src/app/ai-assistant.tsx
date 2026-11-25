import { useLocalSearchParams } from 'expo-router';

import { AssistantScreen } from '../features/ai/AssistantScreen';

/**
 * AI 助手整页：网页的 ai.open 经 shellOpenNative('aiAssistant', {sessionId?}) 打开；
 * 全局浮动按钮在会话页、任务详情页打开时带 dialogId / taskId，在二级网页页面上打开时带那个页面的当前地址 url，
 * 在应用页上打开（含应用里调 ai.open，主页面转开时补上）时带应用入口 appWindow
 */
export default function AiAssistantPage() {
  const { sessionId, dialogId, taskId, url, appWindow } = useLocalSearchParams<{ sessionId?: string; dialogId?: string; taskId?: string; url?: string; appWindow?: string }>();
  return <AssistantScreen sessionId={Number(sessionId) || 0} dialogId={Number(dialogId) || 0} taskId={Number(taskId) || 0} url={url ?? ''} appWindow={appWindow ?? ''} />;
}
