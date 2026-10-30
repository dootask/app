import { router } from 'expo-router';

import { getSharedWebViewModule, PARK_HOST_ID } from '../../../modules/shared-webview';

/**
 * 单 WebView 搬运的导航协调（原型）
 *
 * 全局页面记录只记 H5 层：每层一个占位 hostId 和它的 SPA 层内历史。
 * 规则：WebView 永远挂在记录里最上面的 H5 层；H5 层之间至少隔一个原生页（H5 跳 H5 在层内完成）。
 * 换层时先停到 park（窗口内、被盖住）切路由并等网页回 ready，再挂到目标层，避免滑入时闪旧内容。
 */

export interface H5Layer {
  hostId: string;
  history: string[];
}

export interface TransferResult {
  /** 网页切路由到回 ready 的耗时（ms），-1 表示超时 */
  readyMs: number;
}

const READY_TIMEOUT = 800;
const NATIVE_TEST_ROUTE = '/shared-native-test';

// 全局导航记录本身就是应用级单例状态，不属于某个页面
const layers: H5Layer[] = [];
const waiters = new Map<string, () => void>();
const subscribers = new Set<() => void>();
let hostSeq = 0;
let tokenSeq = 0;
let listening = false;
// 当前 WebView 加载的内容来源（模拟页 html 或真实网页 url），切换来源时需重新加载
let bootedSource: string | null = null;
// 网页回报过的路由（去重，最近的在前），供原生测试页快速选择
const recentRoutes: string[] = [];

function rememberRoutes(history: string[]) {
  for (const route of history) {
    const index = recentRoutes.indexOf(route);
    if (index >= 0) recentRoutes.splice(index, 1);
    recentRoutes.unshift(route);
  }
  recentRoutes.splice(20);
}

export function getRecentRoutes(): readonly string[] {
  return recentRoutes;
}

/** 当前加载的是模拟网页（而非真实 DooTask 网页） */
export function isSimulatedSource(): boolean {
  return bootedSource === 'html';
}

function notify() {
  subscribers.forEach((fn) => fn());
}

export function subscribeLayers(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

export function getLayers(): readonly H5Layer[] {
  return layers;
}

function requireModule() {
  const mod = getSharedWebViewModule();
  if (!mod) throw new Error('当前安装包不含 DooTaskSharedWebView 原生模块');
  return mod;
}

function ensureListener() {
  if (listening) return;
  listening = true;
  requireModule().addListener('onMessage', ({ data, channel }) => {
    // bridge 通道是 eeui 桥接调用，由 SharedBridgeWebView 处理
    if (channel !== 'shell') return;
    let msg: { type?: string; token?: string; history?: string[] };
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (msg.type === 'ready' && msg.token) {
      waiters.get(msg.token)?.();
    } else if ((msg.type === 'route' || msg.type === 'boot') && Array.isArray(msg.history)) {
      // 层内跳转（及网页首次就绪）只更新最上层的历史，返回到这一层时据此恢复
      rememberRoutes(msg.history);
      const top = layers[layers.length - 1];
      if (top) top.history = msg.history;
      notify();
    } else if (msg.type === 'openNative') {
      router.push(NATIVE_TEST_ROUTE);
    }
  });
}

/** 在 park 上把 SPA 切到指定层历史，等网页绘制完成 */
async function navigateParked(history: string[]): Promise<number> {
  const mod = requireModule();
  await mod.setActiveHost(PARK_HOST_ID);
  // 网页尚未回报过路由（真实网页还在启动），无可恢复的历史
  if (history.length === 0) return 0;
  const token = String(++tokenSeq);
  const start = Date.now();
  const ready = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      waiters.delete(token);
      resolve(false);
    }, READY_TIMEOUT);
    waiters.set(token, () => {
      clearTimeout(timer);
      waiters.delete(token);
      resolve(true);
    });
  });
  await mod.evaluate(
    `window.__shellNavigate&&window.__shellNavigate(${JSON.stringify(history)},${JSON.stringify(token)});true;`,
  );
  return (await ready) ? Date.now() - start : -1;
}

export type RootSource = { html: string } | { url: string };

const MAIN_SOURCE = 'main';

/** 主页面（SharedBridgeWebView）占用共享 WebView 时为根层，加载由主页面负责 */
export function registerMainLayer(hostId: string): void {
  ensureListener();
  bootedSource = MAIN_SOURCE;
  layers.splice(0, layers.length, { hostId, history: [] });
  notify();
}

export function isMainLayerActive(): boolean {
  return bootedSource === MAIN_SOURCE;
}

/** 根层（会话列表所在的主页面）首次挂载 */
export async function bootRootLayer(hostId: string, source: RootSource): Promise<void> {
  // 主页面已在用共享 WebView，测试根层重新加载会顶掉主页面
  if (isMainLayerActive()) return;
  ensureListener();
  const mod = requireModule();
  const key = 'html' in source ? 'html' : `url:${source.url}`;
  // 真实网页再次进入时沿用最近一次回报的路由；首次为空，等网页 boot 回报
  const history = 'html' in source ? ['/home'] : recentRoutes.slice(0, 1);
  layers.splice(0, layers.length, { hostId, history });
  notify();
  await mod.setActiveHost(hostId);
  const state = await mod.getState();
  if (!state.created || bootedSource !== key) {
    bootedSource = key;
    if ('html' in source) await mod.loadHtml(source.html, null);
    else await mod.load(source.url);
    return;
  }
  // 再次进入测试时 WebView 仍存活，只需恢复根层路由
  await navigateParked(history);
  await mod.setActiveHost(hostId);
}

export function nextHostId(): string {
  return `L${++hostSeq}`;
}

/** 原生页 → H5：先在 park 上切好路由，再推入新 H5 层（占位挂载时原生侧立即挂上 WebView） */
export async function openH5Layer(route: string): Promise<TransferResult> {
  const readyMs = await navigateParked([route]);
  const hostId = nextHostId();
  layers.push({ hostId, history: [route] });
  notify();
  await requireModule().setActiveHost(hostId);
  router.push({ pathname: '/shared-web-test', params: { hostId } });
  return { readyMs };
}

const pendingCloses = new Map<string, ReturnType<typeof setTimeout>>();

/** H5 层组件卸载时调用；延后一拍执行，开发模式下卸载后立即重新挂载（StrictMode）时可取消 */
export function scheduleCloseH5Layer(hostId: string): void {
  cancelCloseH5Layer(hostId);
  pendingCloses.set(
    hostId,
    setTimeout(() => {
      pendingCloses.delete(hostId);
      void closeH5Layer(hostId);
    }, 0),
  );
}

export function cancelCloseH5Layer(hostId: string): void {
  const timer = pendingCloses.get(hostId);
  if (timer === undefined) return;
  clearTimeout(timer);
  pendingCloses.delete(hostId);
}

/** H5 层出栈：WebView 回到新的最上层 H5，并恢复该层历史 */
async function closeH5Layer(hostId: string): Promise<TransferResult | null> {
  const index = layers.findIndex((layer) => layer.hostId === hostId);
  if (index < 0) return null;
  layers.splice(index);
  notify();
  const top = layers[layers.length - 1];
  if (!top) {
    await requireModule().setActiveHost(PARK_HOST_ID);
    return null;
  }
  const readyMs = await navigateParked(top.history);
  await requireModule().setActiveHost(top.hostId);
  return { readyMs };
}
