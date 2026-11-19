import { File, Paths } from 'expo-file-system';
import { useMemo, useSyncExternalStore } from 'react';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { onShellBoot, onShellEvent, shellRequest, ShellUnavailable } from '../shared-webview/shellRpc';
import type { ComposeValue } from './composer/compose';
import type { ReplyInfo } from './message/types';

/**
 * 断网时排队的文本消息：网络不通发不出去的文本先存下（写到文件，App 重启也在），
 * 网页重新连上服务器时按顺序补发；排了超过 24 小时的转为失败，由用户重发或删除。
 * 不依赖会话页开着，补发出的消息经网页缓存推给正在看的会话
 */

/** 网页端发送时网络不通的错误信息（见 utils/sharedWebViewDialog.js） */
const OFFLINE = 'offline';

/** 排队超过这么久不再自动发 */
const EXPIRE = 24 * 60 * 60 * 1000;

/** 补发停下后隔这么久再试一次（网页没报网络恢复时兜底） */
const RETRY = 30 * 1000;

export interface OutboxItem {
  localId: string;
  dialogId: number;
  /** 回复线程的根消息，0 为整个会话 */
  thread: number;
  value: ComposeValue;
  reply?: ReplyInfo;
  format?: 'auto' | 'md' | 'text';
  silence?: boolean;
  createdAt: number;
  failed: boolean;
}

const file = new File(Paths.document, 'dialog-outbox.json');
let items: OutboxItem[] = load();
const listeners = new Set<() => void>();
let flushing = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function load(): OutboxItem[] {
  try {
    const list = file.exists ? JSON.parse(file.textSync()) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function commit(next: OutboxItem[]) {
  items = next;
  try {
    if (items.length > 0) file.write(JSON.stringify(items));
    else if (file.exists) file.delete();
  } catch {
    // 写不了文件时仍在内存里排队，只是 App 重启后丢失
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 发送失败是不是因为网络不通 */
export function isOffline(error: unknown): boolean {
  return error instanceof Error && error.message === OFFLINE;
}

/** 这个会话（线程）里排队中与排队失败的消息，按排队先后 */
export function useOutbox(dialogId: number, thread: number): OutboxItem[] {
  const all = useSyncExternalStore(subscribe, () => items);
  return useMemo(() => all.filter((item) => item.dialogId === dialogId && item.thread === thread), [all, dialogId, thread]);
}

export function inOutbox(localId: string): boolean {
  return items.some((item) => item.localId === localId);
}

export function enqueue(item: Omit<OutboxItem, 'failed'>) {
  commit([...items.filter((old) => old.localId !== item.localId), { ...item, failed: false }]);
}

export function removeFromOutbox(localId: string) {
  commit(items.filter((item) => item.localId !== localId));
}

/** 重发排队失败的消息：重新计时排队并立即尝试 */
export function retryOutbox(localId: string) {
  commit(items.map((item) => (item.localId === localId ? { ...item, failed: false, createdAt: Date.now() } : item)));
  flushOutbox();
}

function markFailed(localId: string) {
  commit(items.map((item) => (item.localId === localId ? { ...item, failed: true } : item)));
}

/** 按顺序补发；仍然不通就停下，等网络恢复或隔一会再试 */
export async function flushOutbox() {
  if (flushing) return;
  flushing = true;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  try {
    for (;;) {
      const item = items.find((one) => !one.failed);
      if (!item) return;
      if (Date.now() - item.createdAt > EXPIRE) {
        markFailed(item.localId);
        continue;
      }
      try {
        await shellRequest('msg.sendQueued', {
          localId: item.localId,
          dialogId: item.dialogId,
          ...item.value,
          format: item.format,
          silence: item.silence,
          replyId: item.thread || item.reply?.id,
        });
        removeFromOutbox(item.localId);
      } catch (error) {
        // 网络不通，或网页暂时没回应（不确定是否发出，留着等下次连上）：停下
        if (isOffline(error) || error instanceof ShellUnavailable) {
          retryTimer = setTimeout(flushOutbox, RETRY);
          return;
        }
        markFailed(item.localId);
        if (error instanceof Error && error.message) showToast({ message: error.message, type: 'error' });
      }
    }
  } finally {
    flushing = false;
  }
}

let started = false;

/** App 启动时调用一次：网页报网络恢复、网页（重新）加载好时补发 */
export function startOutbox() {
  if (started) return;
  started = true;
  onShellEvent('net.online', () => {
    flushOutbox();
  });
  onShellBoot(() => {
    flushOutbox();
  });
}
