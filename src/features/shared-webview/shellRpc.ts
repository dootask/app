import { getSharedWebView, MAIN_WEBVIEW_ID } from '../../../modules/shared-webview';

/**
 * 原生页经共享 WebView 向网页取数据（网页端见 utils/sharedWebViewShell.js 的 registerShellHandler）
 *
 * - 请求：evaluate window.__shellRequest(id, method, params)，网页回 {type: 'response', id, ok, data | error}
 * - 事件：网页推 {type: 'event', name, data}
 * 网页重新加载（boot）后，进行中的请求不会再有回应，立即以失败结束；依赖网页状态的页面经 onShellBoot 重新订阅。
 * 协议见 docs/chat-rewrite/bridge.md。
 */

const TIMEOUT = 20000;

/** 网页还没装好壳时的回应（与网页端约定） */
const NOT_READY = 'shell not ready';

/** 请求没到网页或没等到回应（超时、网页未就绪或重新加载），网页不一定处理过 */
export class ShellUnavailable extends Error {}

interface Pending {
  resolve: (data: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

// 与 WebView 一样是应用级单例
const pending = new Map<string, Pending>();
const eventListeners = new Map<string, Set<(data: never) => void>>();
const bootListeners = new Set<() => void>();
let seq = 0;

/** timeout：毫秒，逐条处理的批量操作可放宽 */
export function shellRequest<T>(method: string, params: object = {}, timeout = TIMEOUT): Promise<T> {
  const mod = getSharedWebView(MAIN_WEBVIEW_ID);
  if (!mod) return Promise.reject(new Error('当前安装包不含 DooTaskSharedWebView 原生模块'));
  const id = String(++seq);
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => settle(id, false, `请求超时：${method}`, true), timeout);
    pending.set(id, { resolve: resolve as (data: unknown) => void, reject, timer });
    const args = [id, method, params].map((value) => JSON.stringify(value)).join(',');
    // 网页还没装好壳（启动中或旧版网页）时直接回失败，不必等超时
    const fallback = JSON.stringify(JSON.stringify({ type: 'response', id, ok: false, error: NOT_READY }));
    mod
      .evaluate(`window.__shellRequest?window.__shellRequest(${args}):window.SharedWebView.postMessage(${fallback});true;`)
      .catch((error: unknown) => settle(id, false, String(error), true));
  });
}

function settle(id: string, ok: boolean, payload: unknown, unavailable = false) {
  const request = pending.get(id);
  if (!request) return;
  pending.delete(id);
  clearTimeout(request.timer);
  if (ok) request.resolve(payload);
  else request.reject(unavailable ? new ShellUnavailable(String(payload)) : new Error(String(payload)));
}

export function onShellEvent<T>(name: string, listener: (data: T) => void): () => void {
  let listeners = eventListeners.get(name);
  if (!listeners) {
    listeners = new Set();
    eventListeners.set(name, listeners);
  }
  const set = listeners;
  set.add(listener as (data: never) => void);
  return () => set.delete(listener as (data: never) => void);
}

/** 网页启动（含重新加载）：之前在网页里建立的订阅都已失效 */
export function onShellBoot(listener: () => void): () => void {
  bootListeners.add(listener);
  return () => bootListeners.delete(listener);
}

/** 由 coordinator 的消息监听调用；返回 true 表示是本模块的消息 */
export function handleShellRpcMessage(msg: { type?: string; id?: string; ok?: boolean; data?: unknown; error?: string; name?: string }): boolean {
  if (msg.type === 'response' && msg.id) {
    settle(msg.id, !!msg.ok, msg.ok ? msg.data : msg.error, !msg.ok && msg.error === NOT_READY);
    return true;
  }
  if (msg.type === 'event' && msg.name) {
    eventListeners.get(msg.name)?.forEach((listener) => listener(msg.data as never));
    return true;
  }
  return false;
}

export function notifyShellBoot(): void {
  for (const id of [...pending.keys()]) settle(id, false, '网页已重新加载', true);
  bootListeners.forEach((listener) => listener());
}
