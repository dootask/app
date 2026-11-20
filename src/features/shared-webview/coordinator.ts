import { router } from 'expo-router';

import { getSharedWebViewModule, PARK_HOST_ID } from '../../../modules/shared-webview';
import { getPage } from '../../bridge/pages';
import { handleShellRpcMessage, notifyShellBoot } from './shellRpc';

/**
 * 单 WebView 搬运的导航协调
 *
 * 全局页面记录只记 H5 层：每层一个占位 hostId 和它的层状态（SPA 层内历史 + 打开的会话窗口、任务详情、微应用）。
 * 规则：WebView 永远挂在记录里最上面的 H5 层；H5 层之间至少隔一个原生页（H5 跳 H5 在层内完成）。
 * 原生页里打开网页内容（项目页、微应用等）时，网页发 openLayer，在原生页上面叠一层 H5（见 openWebLayer）。
 * 换层时先停到 park（窗口内、被盖住）切路由并等网页回 ready，再挂到目标层，避免滑入时闪旧内容。
 * 原生页完全盖住最上层 H5 时，该页面被移出窗口，WebView 随之冻结（Android 上 JS 与消息排队；iOS 上不再绘制、
 * 计时器被限流、进程可能被挂起，AI 流式回复因此卡住再一下子冒出来），而原生页的数据全靠它取，此时 WebView 改停 park（见 coverTopLayer）。
 */

/** 网页回报的层状态，见网页端 utils/sharedWebViewShell.js */
export interface LayerState {
  history: string[];
  dialogId: number;
  taskId: number;
  /** 打开的微应用 */
  microApps: string[];
  /** 为微应用这类浮层叠的层：浮层关掉后自动退出 */
  overlay: boolean;
}

export interface H5Layer extends LayerState {
  hostId: string;
}

export interface TransferResult {
  /** 网页切路由到回 ready 的耗时（ms），-1 表示超时 */
  readyMs: number;
}

const READY_TIMEOUT = 800;
/** 网页在新层里打开内容的等待上限，微应用要等它真正打开（网页那边最多等 1 秒） */
const LAYER_TIMEOUT = 1500;

/** 网页可经 shellOpenNative(name, params) 打开的原生页：名称 → 路由 */
const NATIVE_PAGES: Record<string, string> = {
  test: '/shared-native-test',
  dialog: '/dialog',
  task: '/task',
  taskAdd: '/task-add',
  taskQuickAdd: '/task-quick-add',
  taskMove: '/task-move',
  taskSend: '/task-send',
  aiAssistant: '/ai-assistant',
  aiGenerate: '/ai-generate',
  userProfile: '/user-profile',
  groupCreate: '/group-create',
  groupPick: '/group-pick',
  userSelect: '/user-select',
  fileSend: '/file-send',
  reportShare: '/report-share',
  projectAdd: '/project-add',
  meetingCreate: '/meeting-create',
  meetingJoin: '/meeting-join',
};

/** 判断栈里的页面是否就是要打开的那一页的参数键，各页按自己的主键比对 */
const SAME_PAGE_KEYS: Record<string, string> = {
  dialog: 'dialogId',
  task: 'taskId',
  userProfile: 'userid',
};

/** 只从原生页里打开的下级页（如会话信息页），退回网页时与所属的原生页一起弹出 */
const NATIVE_SUB_PAGES = ['/dialog-info', '/dialog-members', '/user-tags', '/user-groups', '/user-works', '/bot-settings', '/dialog-search', '/dialog-media', '/dialog-report', '/dialog-merge', '/dialog-long', '/dialog-math'];

/** 栈里的路由名是否为网页打开的原生页或其下级页 */
export function isWebOpenedPage(routeName: string): boolean {
  const path = `/${routeName}`;
  return Object.values(NATIVE_PAGES).includes(path) || NATIVE_SUB_PAGES.includes(path);
}

const emptyState = (history: string[] = []): LayerState => ({ history, dialogId: 0, taskId: 0, microApps: [], overlay: false });

/** 网页回报的层状态（字段可能缺省）整理成 LayerState */
function toLayerState(msg: Partial<LayerState>): LayerState {
  return {
    history: Array.isArray(msg.history) ? msg.history : [],
    dialogId: Number(msg.dialogId) || 0,
    taskId: Number(msg.taskId) || 0,
    microApps: Array.isArray(msg.microApps) ? msg.microApps : [],
    overlay: !!msg.overlay,
  };
}

// 全局导航记录本身就是应用级单例状态，不属于某个页面
const layers: H5Layer[] = [];
/** 等网页回 ready 的回调，参数为 ready 消息里的 cancel */
const waiters = new Map<string, (cancel: boolean) => void>();
const subscribers = new Set<() => void>();
/** 当前显示的原生页可认领网页的打开请求（返回 true 即已就地处理，不再压新页），见 claimNativeOpen */
const claims = new Map<string, (params: Record<string, string>) => boolean>();

/**
 * 原生页显示期间认领网页打开同名原生页的请求（如再次打开正在看的会话时就地定位，不重复压页）。
 * 后注册的覆盖先注册的；返回取消函数，只取消自己那次注册
 */
export function claimNativeOpen(name: string, claim: (params: Record<string, string>) => boolean): () => void {
  claims.set(name, claim);
  return () => {
    if (claims.get(name) === claim) claims.delete(name);
  };
}

/** 导航状态里用到的部分 */
interface NavState {
  index?: number;
  routes: { name: string; params?: Record<string, string>; state?: NavState }[];
}

/** 根导航容器，用来查看栈里的上一页；应用级单例，见 registerNavigation */
let navigation: { getRootState(): unknown } | null = null;

/** 根布局挂载时登记导航容器 */
export function registerNavigation(ref: NonNullable<typeof navigation>): void {
  navigation = ref;
}

/** 上一页就是要打开的这一页（如任务 → 会话 → 再点回同一个任务）：返回它，不再一层层往上叠 */
function backToSamePage(name: string, params: Record<string, string>): boolean {
  const key = SAME_PAGE_KEYS[name];
  // 带消息定位的会话、回复线程不算同一页
  if (!key || params.msgId || params.threadId) return false;
  // 页面栈在 expo-router 的根导航（__root）里面，顺着当前页往下找到最里层
  let state = navigation?.getRootState() as NavState | undefined;
  while (state) {
    const nested = state.routes[state.index ?? state.routes.length - 1]?.state;
    if (!nested) break;
    state = nested;
  }
  const routes = state?.routes ?? [];
  const prev = routes[routes.length - 2];
  if (prev?.name !== name || prev.params?.threadId || String(prev.params?.[key]) !== String(params[key])) return false;
  router.back();
  return true;
}

/** 新页的首屏数据（入口已有的），新页挂载时取走；只留最近一次，见 takeNativePreload */
let preload: { name: string; params: Record<string, string>; data: unknown } | null = null;

/**
 * 打开网页可打开的原生页：当前页认领了就留在原地，上一页就是它就返回，否则压新页。
 * data 为首屏数据（网页缓存里已有的，或原生入口手上的），新页先用它显示，不必等第一次请求
 */
export function openNativePage(name: string, params: Record<string, string>, data?: unknown): void {
  const route = NATIVE_PAGES[name];
  if (!route || claims.get(name)?.(params) || backToSamePage(name, params)) return;
  preload = data ? { name, params, data } : null;
  router.push({ pathname: route, params } as never);
}

/** 新页取走打开时随带的首屏数据：name 与 key 对应的参数都对上才算（不是这次打开的就不要） */
export function takeNativePreload<T>(name: string, key: string, value: string | number): T | null {
  if (preload?.name !== name || String(preload.params[key]) !== String(value)) return null;
  const { data } = preload;
  preload = null;
  return data as T;
}

let hostSeq = 0;
let tokenSeq = 0;
let listening = false;
// 当前 WebView 加载的内容来源（模拟页 html 或真实网页 url），切换来源时需重新加载
let bootedSource: string | null = null;
// 网页回报过的路由（去重，最近的在前），供原生测试页快速选择
const recentRoutes: string[] = [];
// 主页面在桥接注册表里的页面名，上层 H5 的返回键经它转给网页
let mainPageName: string | null = null;
// 盖在 H5 层上的原生页，各记盖上时的层数；有原生页盖着最上层时 WebView 停 park
const covers = new Set<{ depth: number }>();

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
    let msg: Partial<LayerState> & { type?: string; token?: string; cancel?: boolean; name?: string; params?: Record<string, string>; preload?: unknown };
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (handleShellRpcMessage(msg)) return;
    if (msg.type === 'ready' && msg.token) {
      waiters.get(msg.token)?.(!!msg.cancel);
    } else if ((msg.type === 'state' || msg.type === 'route' || msg.type === 'boot') && Array.isArray(msg.history)) {
      // 层内跳转、开关弹窗（及网页启动）只更新最上层的状态，返回到这一层时据此恢复
      rememberRoutes(msg.history);
      const top = layers[layers.length - 1];
      if (top) Object.assign(top, toLayerState(msg));
      // 网页启动（含重载）后重新告知层深度与可用原生页
      if (msg.type === 'boot') {
        void setupWeb();
        notifyShellBoot();
      }
      notify();
    } else if (msg.type === 'exitLayer') {
      // 上层 H5 在层底返回：弹出该层页面，卸载时由 scheduleCloseH5Layer 换层
      if (layers.length > 1 && router.canGoBack()) router.back();
    } else if (msg.type === 'openLayer' && msg.token) {
      void openWebLayer(toLayerState(msg), msg.token);
    } else if (msg.type === 'openNative') {
      openNativePage(msg.name ?? 'test', msg.params ?? {}, msg.preload);
    }
  });
}

function setupWeb() {
  const config = { depth: Math.max(layers.length - 1, 0), nativePages: Object.keys(NATIVE_PAGES) };
  return requireModule().evaluate(`window.__shellSetup&&window.__shellSetup(${JSON.stringify(config)});true;`);
}

/** WebView 此刻应挂的占位：最上层 H5，或被原生页盖住时的 park */
function targetHostId(): string {
  const top = layers[layers.length - 1];
  if (!top) return PARK_HOST_ID;
  for (const cover of covers) {
    if (cover.depth === layers.length) return PARK_HOST_ID;
  }
  return top.hostId;
}

/**
 * 原生页盖住最上层 H5（Android 在入场动画结束后、iOS 在开始时调用）：WebView 停到 park，保持在窗口内继续运行。
 * 原生页出场前调用返回的函数，WebView 回到 H5 层（搬走时留有快照，出场动画、iOS 侧滑返回期间不会露空）。
 */
export function coverTopLayer(): () => void {
  const cover = { depth: layers.length };
  covers.add(cover);
  void requireModule().setActiveHost(targetHostId());
  return () => {
    if (!covers.delete(cover)) return;
    void requireModule().setActiveHost(targetHostId());
  };
}

/** 层内已没有可退的：无层内历史、无打开的会话或任务、微应用不超过 apps 个 */
function atBottom(layer: H5Layer, apps: number): boolean {
  return layer.history.length <= 1 && !layer.dialogId && !layer.taskId && layer.microApps.length <= apps;
}

/**
 * 最上层 H5 是否已到底，此时返回即退出该层（iOS 据此启用原生侧滑）。
 * 浮层叠的层只开着自己那个微应用也算到底，侧滑直接退出本层；与网页的 isShellNativeSwipeBack 一致
 */
export function isTopLayerAtBottom(): boolean {
  const top = layers[layers.length - 1];
  return !top || atBottom(top, top.overlay ? 1 : 0);
}

/** 该层是为浮层叠的、是最上层，且浮层已全部关掉：应退出该层 */
export function isOverlayLayerDone(hostId: string): boolean {
  const top = layers[layers.length - 1];
  return layers.length > 1 && top?.hostId === hostId && top.overlay && atBottom(top, 0);
}

/** 主页面的桥接页面，上层 H5 的 Android 返回键经它交给网页处理 */
export function getMainPage() {
  return mainPageName ? getPage(mainPageName) : undefined;
}

/** 在 park 上把 SPA 恢复到指定层状态，等网页绘制完成；depth 为该层在记录里的下标 */
async function navigateParked(state: LayerState, depth: number): Promise<number> {
  const mod = requireModule();
  await mod.setActiveHost(PARK_HOST_ID);
  // 网页尚未回报过路由（真实网页还在启动），无可恢复的历史
  if (state.history.length === 0) return 0;
  const token = String(++tokenSeq);
  const start = Date.now();
  const ready = waitReady(token, READY_TIMEOUT);
  await mod.evaluate(
    `window.__shellNavigate&&window.__shellNavigate(${JSON.stringify({ ...state, depth })},${JSON.stringify(token)});true;`,
  );
  return (await ready) ? Date.now() - start : -1;
}

/** 等网页回 ready：返回 ready 带的 cancel，超时为 null */
function waitReady(token: string, timeout: number): Promise<{ cancel: boolean } | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiters.delete(token);
      resolve(null);
    }, timeout);
    waiters.set(token, (cancel) => {
      clearTimeout(timer);
      waiters.delete(token);
      resolve({ cancel });
    });
  });
}

/**
 * 原生页里打开网页内容（网页发 openLayer）：先记下新层，网页回报的状态从此记到新层上；
 * 网页在 park 上把内容打开、回 ready 后再推入 H5 层页面（超时也推，避免点了没反应）。
 * ready 带 cancel（浮层没打开，如应用以新窗口打开）时撤掉新层，网页那边已自行恢复下层
 */
async function openWebLayer(state: LayerState, token: string): Promise<void> {
  const layer: H5Layer = { hostId: nextHostId(), ...state };
  layers.push(layer);
  notify();
  const ready = await waitReady(token, LAYER_TIMEOUT);
  if (ready?.cancel) {
    const index = layers.indexOf(layer);
    if (index >= 0) layers.splice(index, 1);
    notify();
    return;
  }
  await requireModule().setActiveHost(targetHostId());
  router.push({ pathname: '/web-layer', params: { hostId: layer.hostId } });
}

export type RootSource = { html: string } | { url: string };

const MAIN_SOURCE = 'main';

/** 主页面（SharedBridgeWebView）占用共享 WebView 时为根层，加载由主页面负责 */
export function registerMainLayer(hostId: string, pageName: string): void {
  ensureListener();
  bootedSource = MAIN_SOURCE;
  mainPageName = pageName;
  layers.splice(0, layers.length, { hostId, ...emptyState() });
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
  layers.splice(0, layers.length, { hostId, ...emptyState(history) });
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
  await navigateParked(emptyState(history), 0);
  await mod.setActiveHost(hostId);
}

export function nextHostId(): string {
  return `L${++hostSeq}`;
}

/** 原生页 → H5：先在 park 上切好路由，再推入新 H5 层（占位挂载时原生侧立即挂上 WebView） */
export async function openH5Layer(route: string): Promise<TransferResult> {
  const state = emptyState([route]);
  const readyMs = await navigateParked(state, layers.length);
  const hostId = nextHostId();
  layers.push({ hostId, ...state });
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
  const readyMs = await navigateParked(top, layers.length - 1);
  await requireModule().setActiveHost(targetHostId());
  return { readyMs };
}
