import { router } from 'expo-router';

/** 退回会话页定位：每次 locateAt 不同，同一条消息也能再定位 */
export function locateMsg(dialogId: number, msgId: number) {
  router.dismissTo({ pathname: '/dialog', params: { dialogId, msgId, locateAt: Date.now() } });
}
