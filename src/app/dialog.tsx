import { useLocalSearchParams } from 'expo-router';

import { DialogScreen } from '../features/dialog/DialogScreen';

/**
 * 原生会话页，由网页 openDialog 经壳协议 shellOpenNative('dialog', {dialogId, msgId}) 打开；
 * 带 threadId 为该消息的回复线程，由会话页点「(*)条回复」打开；
 * 搜索页点结果时带 msgId 和 locateAt 退回本页再定位一次；
 * 带 compose 打开后直接弹出发起投票 / 接龙（网页应用页「群投票」「群接龙」选好群后）
 */
export default function DialogPage() {
  const { dialogId, msgId, threadId, locateAt, compose } = useLocalSearchParams<{ dialogId: string; msgId?: string; threadId?: string; locateAt?: string; compose?: string }>();
  return (
    <DialogScreen
      key={`${dialogId}-${threadId ?? 0}`}
      dialogId={Number(dialogId) || 0}
      msgId={Number(msgId) || 0}
      thread={Number(threadId) || 0}
      locateAt={Number(locateAt) || 0}
      compose={compose === 'vote' || compose === 'wordChain' ? compose : undefined}
    />
  );
}
