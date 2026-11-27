import { router } from 'expo-router';
import type { EdgeInsets } from 'react-native-safe-area-context';

import { getSharedWebView, MAIN_WEBVIEW_ID, PARK_HOST_ID, type SharedWebView } from '../../../modules/shared-webview';
import { userAgentSuffix } from '../../bridge/BridgeWebView';
import { SAFE_AREA_KEY } from '../../bridge/modules/eeui/device';
import { connectSharedBridge, type SharedBridgeConnection } from '../../bridge/sharedBridge';
import { bridgeStore } from '../../bridge/store';
import { MAIN_WEB_URL } from '../../config';

/**
 * 应用窗口（docs/microapp-window/plan.md）：每个打开的应用一个独立 WebView，挂在整页的 /micro-app 上
 * - 普通应用：WebView 加载内置网页 #/single/apps/:name，接 eeui 桥，网页经 SharedWebView 通道和这里说话
 * - 外部应用：WebView 直接加载外部地址（登记了 SDK 的开 __dootaskHost 通道），上面叠宿主 WebView（#/single/apps-inject/:name）跑协议会话
 * - 返回（导航栏返回、Android 返回键、iOS 侧滑）：应用登记了 onNativeBack 时发给网页，否则离开
 * - 离开（返回、胶囊「×」、系统把页面栈换掉）：页面出栈，WebView 停 park、网页休眠，转到后台（没有悬浮球，
 *   从应用中心等入口再打开时恢复）；不问应用，一定走得了
 * - 关闭（胶囊菜单「关闭应用」问过应用、应用自己 close()）：页面出栈后销毁 WebView
 * - 临时页面（transient，入口不在任何菜单里，如 OKR 详情）：离开也是出栈后销毁，不转后台，应用条不列
 * - 后台最多 MAX_BACKGROUND 个：离开后超出时从最早的开始问（不弹确认），拦住的留下
 * 打开的应用是应用级状态，不属于某个页面
 */

export type OverlayMode = 'full' | 'toast' | 'hidden';

/** 主页面网页发来的应用信息（网页 shared-webview/shell.ts 的 ShellMicroApp） */
export interface MicroAppInfo {
  name: string;
  title: string;
  url: string;
  icon: string;
  external: boolean;
  sdk: boolean;
  origins: string[];
  immersive: boolean;
  /** 临时页面：离开就销毁，不转后台，应用条不列 */
  transient: boolean;
  /** 沉浸式胶囊一出现的位置（menu_items 的 capsule.position.mobile，top 从安全区下沿算），缺的一边用默认值 */
  capsule?: { top?: number; right?: number };
  background: { light: string; dark: string };
}

/** 和网页 SDK getCapsuleRect 报的一致（网页 microapp/host.ts 的 CAPSULE_SIZE、capsuleLayout 移动端）：标题栏 44，胶囊离上 7、右 12，沉浸式默认同位置 */
export const CAPSULE_SIZE = { width: 85, height: 30 };
export const CAPSULE_LAYOUT = { titleBar: 44, top: 7, right: 12 };

/** 沉浸式胶囊离安全区下沿、右边的距离 */
export interface CapsuleOffset {
  top: number;
  right: number;
}

export interface CapsuleMenu {
  label: string;
  value: string;
}

export interface MicroAppWindow {
  readonly name: string;
  info: MicroAppInfo;
  /** 应用自己的胶囊菜单 */
  menus: CapsuleMenu[];
  /** 沉浸式胶囊的位置：先用配置的，网页起来后按网页算的（应用 setCapsulePosition 会改） */
  capsule: CapsuleOffset;
  /** 原生返回交给网页（应用登记了 onNativeBack，或网页里开着弹层）；iOS 这时关掉系统侧滑 */
  nativeBack: boolean;
  /** 交给网页时，iOS 侧滑画返回指示器 */
  indicator: boolean;
  /** 外部应用宿主层的显示方式 */
  overlay: OverlayMode;
  /** 离开后在后台（WebView 停 park） */
  parked: boolean;
  parkedAt: number;
  /** 普通应用还在加载（网页启动 + 应用页面加载），原生显示加载圈；外部应用不显示 */
  loading: boolean;
}

interface Surface {
  webView: SharedWebView;
  connection: SharedBridgeConnection | null;
}

interface WindowState extends MicroAppWindow {
  /** 普通应用为内置网页，外部应用为外部页面 */
  app: Surface;
  /** 外部应用（SDK）的宿主层 */
  host: Surface | null;
  /** 页面已压栈、还没出栈 */
  shown: boolean;
  /** 页面出栈后关闭（否则转到后台） */
  closing: boolean;
  /** 网页休眠中 */
  hibernated: boolean;
  /** 页面登记的退出方法 */
  dismiss: (() => void) | null;
  /** 外部页面当前所在的地址（浏览器打开、复制链接用），没跳转过时为入口地址 */
  pageUrl: string;
  subs: { remove(): void }[];
}

const MAX_BACKGROUND = 5;
/** 挤掉后台应用时等应用回复的时长：网页那边问应用最多 2 秒，再留出来回的余量 */
const EVICT_TIMEOUT = 3000;

const windows = new Map<string, WindowState>();
/** 正在创建的（创建要等原生），连点两次不建两个 */
const creating = new Set<string>();
/** 正在挤掉的后台应用：应用回 close（或关掉了）为 true，回 evictBlocked 为 false */
const evictions = new Map<string, (closed: boolean) => void>();
const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version += 1;
  listeners.forEach((listener) => listener());
}

export function subscribeMicroApps(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 变化计数，给 useSyncExternalStore 用 */
export function microAppsVersion(): number {
  return version;
}

export function getMicroAppWindow(name: string): MicroAppWindow | undefined {
  return windows.get(name);
}

/** 打开着的应用（后台的、页面栈里的），不含临时页面 */
export function openedMicroApps(): MicroAppWindow[] {
  return [...windows.values()].filter((win) => !win.info.transient);
}

/** 后台的应用，最近离开的在前 */
function parkedWindows(): WindowState[] {
  return [...windows.values()].filter((win) => win.parked).sort((a, b) => b.parkedAt - a.parkedAt);
}

/** 应用 WebView 的占位 */
export function appHostId(name: string): string {
  return `micro-app:${name}`;
}

/** 外部应用宿主层的占位 */
export function overlayHostId(name: string): string {
  return `micro-app-host:${name}`;
}

const NO_SAFE_AREA = { top: 0, bottom: 0, left: 0, right: 0 };

/** 内置网页的页面（普通应用本身、外部应用的宿主层）：接 eeui 桥，UA 跟随系统主题 */
async function connectWebPage(id: string, name: string, path: string): Promise<Surface> {
  const webView = getSharedWebView(id)!;
  await webView.create({ bridge: true });
  void webView.setUserAgentSuffix(userAgentSuffix(bridgeStore.themeName));
  const url = `${MAIN_WEB_URL}#/single/${path}/${encodeURIComponent(name)}`;
  const connection = connectSharedBridge(webView, { pageName: id, pageType: 'app', url, params: {} }, {
    extraScript: `window.__dootaskAppWindow=${JSON.stringify({ name })};`,
  });
  // 应用页打开前先当没有安全区；打开后由应用页按沉浸式与否填上（setMicroAppSafeArea）
  connection.page.state.set(SAFE_AREA_KEY, NO_SAFE_AREA);
  void connection.load(url);
  return { webView, connection };
}

/** 配置的胶囊位置，缺的一边用默认值（同网页 microapp/host.ts 的 capsuleRect） */
function defaultCapsule(info: MicroAppInfo): CapsuleOffset {
  const finite = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
  return { top: finite(info.capsule?.top, CAPSULE_LAYOUT.top), right: finite(info.capsule?.right, CAPSULE_LAYOUT.right) };
}

async function createWindow(info: MicroAppInfo): Promise<WindowState> {
  const { name } = info;
  const id = `app:${name}`;
  let app: Surface;
  let host: Surface | null = null;
  if (info.external) {
    const webView = getSharedWebView(id)!;
    await webView.create({ bridge: false, hostOrigins: info.sdk ? info.origins : undefined });
    void webView.load(info.url);
    app = { webView, connection: null };
    if (info.sdk) host = await connectWebPage(`host:${name}`, name, 'apps-inject');
  } else {
    app = await connectWebPage(id, name, 'apps');
  }
  const win: WindowState = {
    name, info, menus: [], capsule: defaultCapsule(info), nativeBack: false, indicator: true, overlay: 'hidden', parked: false, parkedAt: 0, loading: !info.external,
    app, host, shown: false, closing: false, hibernated: false, dismiss: null, pageUrl: info.url, subs: [],
  };
  // 普通应用的网页、外部应用的宿主层经 SharedWebView 通道发来窗口消息
  const windowPage = host ?? app;
  win.subs.push(windowPage.webView.addListener('onMessage', ({ data, channel }) => {
    if (channel === 'shell') handleWindowMessage(win, data);
  }));
  if (info.external) {
    // 外部页面里点开的新窗口留在本页打开
    win.subs.push(app.webView.addListener('onOpenWindow', ({ targetUrl }) => void app.webView.load(targetUrl)));
    win.subs.push(app.webView.addListener('onUrlChange', ({ url }) => {
      if (url) win.pageUrl = url;
    }));
  }
  if (host) {
    // 外部页面的协议消息（原生已只收登记范围内 origin 的主框架）交给宿主层
    win.subs.push(app.webView.addListener('onMessage', ({ data, channel }) => {
      if (channel === 'host') sendToWindow(win, { type: 'appMessage', data });
    }));
  }
  windows.set(name, win);
  return win;
}

/** 发给应用窗口的网页：普通应用为应用 WebView，外部应用为宿主层 */
function sendToWindow(win: WindowState, message: Record<string, unknown>) {
  const surface = win.host ?? win.app;
  void surface.webView.evaluate(`window.__appWindowReceive&&window.__appWindowReceive(${JSON.stringify(message)});true;`);
}

/** 主页面网页发给应用窗口的消息（shellSendAppWindow，如原生选择会员页的确定、关闭） */
export function sendMicroAppWindow(name: string, message: unknown): void {
  const win = windows.get(name);
  if (win && message && typeof message === 'object') sendToWindow(win, message as Record<string, unknown>);
}

/** 外部应用没有 SDK：没有网页可问、可休眠 */
function askable(win: WindowState): boolean {
  return !win.info.external || !!win.host;
}

/** 主页面网页执行转来的事（网页 shared-webview/app-window.ts） */
function sendToMain(event: Record<string, unknown>) {
  void getSharedWebView(MAIN_WEBVIEW_ID)?.evaluate(`window.__shellAppWindow&&window.__shellAppWindow(${JSON.stringify(event)});true;`);
}

function handleWindowMessage(win: WindowState, data: string) {
  let msg: { type?: string; [key: string]: unknown };
  try {
    msg = JSON.parse(data);
  } catch {
    return;
  }
  switch (msg.type) {
    case 'menus':
      win.menus = Array.isArray(msg.menus)
        ? (msg.menus as CapsuleMenu[]).filter((menu) => typeof menu?.label === 'string' && typeof menu.value === 'string')
        : [];
      notify();
      break;
    case 'capsule':
      if (typeof msg.top === 'number' && typeof msg.right === 'number') {
        win.capsule = { top: msg.top, right: msg.right };
        notify();
      }
      break;
    case 'nativeBack':
      win.nativeBack = !!msg.enabled;
      win.indicator = msg.indicator !== false;
      notify();
      break;
    case 'leave':
      leaveMicroApp(win.name);
      break;
    case 'loading':
      if (!win.info.external) {
        win.loading = !!msg.loading;
        notify();
      }
      break;
    case 'close':
      closeMicroApp(win.name);
      break;
    case 'evictBlocked':
      evictions.get(win.name)?.(false);
      break;
    case 'main':
      // 交给主页面的事（全局命令、打开原生页等，原生页只有主页面能开），带上是哪个应用窗口，主页面回消息时用
      if (msg.event && typeof msg.event === 'object') sendToMain({ ...(msg.event as Record<string, unknown>), window: win.name });
      break;
    case 'overlay':
      if (msg.mode === 'full' || msg.mode === 'toast' || msg.mode === 'hidden') {
        win.overlay = msg.mode;
        notify();
      }
      break;
    case 'hostMessage':
      if (typeof msg.data === 'string') {
        // 执行前再核对一次页面 origin：跳到登记范围外的页面收不到
        const origins = JSON.stringify(win.info.origins);
        void win.app.webView.evaluate(`(function(){if(${origins}.indexOf(location.origin)>=0&&window.__dootaskReceive)window.__dootaskReceive(${JSON.stringify(msg.data)})})();true;`);
      }
      break;
  }
}

function pushPage(win: WindowState) {
  win.shown = true;
  router.push({ pathname: '/micro-app', params: { name: win.name } });
}

/** 主页面网页打开应用（shellOpenMicroApp）：已打开的换上新配置，后台的恢复，没显示的压页 */
export async function openMicroApp(info: MicroAppInfo): Promise<void> {
  if (!info?.name) return;
  const win = windows.get(info.name);
  if (!win) {
    if (creating.has(info.name)) return;
    creating.add(info.name);
    try {
      pushPage(await createWindow(info));
    } finally {
      creating.delete(info.name);
    }
    return;
  }
  const changed = win.info.url !== info.url;
  win.info = info;
  if (changed) {
    win.capsule = defaultCapsule(info);
    // 内置网页按 name 从缓存读最新配置，重新加载即可；外部页面换地址
    if (win.info.external) {
      win.pageUrl = info.url;
      void win.app.webView.load(info.url);
    } else void win.app.webView.reload();
    void win.host?.webView.reload();
  }
  notify();
  if (win.parked) {
    restoreWindow(win);
  } else if (win.shown) {
    // 应用页上面压了别的页（如应用里打开的任务）：回到应用页
    router.dismissTo({ pathname: '/micro-app', params: { name: win.name } });
  } else {
    pushPage(win);
  }
}

/** 应用页挂载：WebView 挂到页面的占位上，登记退出方法；返回卸载时调用的函数（关闭的、临时页面销毁，其他转到后台） */
export function attachMicroAppPage(name: string, dismiss: () => void): () => void {
  const win = windows.get(name);
  if (!win) return () => {};
  win.dismiss = dismiss;
  void win.app.webView.setActiveHost(appHostId(name));
  void win.host?.webView.setActiveHost(overlayHostId(name));
  return () => {
    // 新的应用页已经接手
    if (win.dismiss !== dismiss) return;
    win.dismiss = null;
    win.shown = false;
    if (win.closing || win.info.transient) {
      destroyWindow(win);
      return;
    }
    void win.app.webView.setActiveHost(PARK_HOST_ID);
    void win.host?.webView.setActiveHost(PARK_HOST_ID);
    win.parked = true;
    win.parkedAt = Date.now();
    if (askable(win)) setHibernated(win, true);
    notify();
    void trimBackground();
  };
}

function setHibernated(win: WindowState, value: boolean) {
  if (win.hibernated === value) return;
  win.hibernated = value;
  sendToWindow(win, { type: 'hibernate', value });
}

/** 问后台的应用能不能挤掉（网页问 onBeforeClose，不弹确认）；没 SDK 的外部应用直接关 */
function evict(win: WindowState): Promise<boolean> {
  if (!askable(win)) {
    closeMicroApp(win.name);
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      // 网页那边没回（卡住、没加载完）：还在后台就照样关
      settle(true);
      if (win.parked) closeMicroApp(win.name);
    }, EVICT_TIMEOUT);
    const settle = (closed: boolean) => {
      clearTimeout(timer);
      evictions.delete(win.name);
      resolve(closed);
    };
    evictions.set(win.name, settle);
    sendToWindow(win, { type: 'evict' });
  });
}

/** 后台超过上限：从最早的开始问，拦住的留下；等的时候恢复了、关了的跳过 */
let trimming = false;
async function trimBackground() {
  if (trimming) return;
  trimming = true;
  try {
    for (const old of parkedWindows().reverse()) {
      if (parkedWindows().length <= MAX_BACKGROUND) break;
      if (windows.get(old.name) === old && old.parked) await evict(old);
    }
  } finally {
    trimming = false;
  }
}

function destroyWindow(win: WindowState) {
  if (windows.get(win.name) !== win) return;
  windows.delete(win.name);
  evictions.get(win.name)?.(true);
  win.subs.forEach((sub) => sub.remove());
  for (const surface of [win.app, win.host]) {
    surface?.connection?.disconnect();
    void surface?.webView.destroy();
  }
  notify();
}

/** 直接关闭（问过应用了，或应用自己 close()） */
export function closeMicroApp(name: string): void {
  const win = windows.get(name);
  if (!win) return;
  win.closing = true;
  if (win.shown && win.dismiss) win.dismiss();
  else if (!win.shown) destroyWindow(win);
}

/** 胶囊菜单「关闭应用」：网页问过应用（拦住时弹确认）后回 close；还在加载、没 SDK 的外部应用直接关 */
export function requestCloseMicroApp(name: string): void {
  const win = windows.get(name);
  if (!win) return;
  if (win.loading || !askable(win)) closeMicroApp(name);
  else sendToWindow(win, { type: 'requestClose' });
}

/** 返回（导航栏返回、Android 返回键、iOS 左边缘右滑）：交给网页时发 nativeBack，否则离开 */
export function nativeBackMicroApp(name: string): void {
  const win = windows.get(name);
  if (!win?.shown) return;
  if (win.nativeBack && askable(win)) sendToWindow(win, { type: 'nativeBack' });
  else leaveMicroApp(name);
}

/** 离开（胶囊「×」、返回）：页面退出，卸载时转到后台（attachMicroAppPage） */
export function leaveMicroApp(name: string): void {
  windows.get(name)?.dismiss?.();
}

/** 从后台恢复，休眠的唤醒 */
function restoreWindow(win: WindowState) {
  win.parked = false;
  setHibernated(win, false);
  notify();
  pushPage(win);
}

/**
 * 应用网页的安全区：沉浸式整页铺满屏幕，网页和应用自己让出上下安全区（传 insets）；其他时候没有（传 null）
 * 改完通知网页重取，网页再告诉应用（safe_area 事件）
 */
export function setMicroAppSafeArea(name: string, insets: EdgeInsets | null): void {
  const win = windows.get(name);
  if (!win) return;
  for (const surface of [win.app, win.host]) surface?.connection?.page.state.set(SAFE_AREA_KEY, insets ?? NO_SAFE_AREA);
  sendToWindow(win, { type: 'safeArea' });
}

/** 胶囊里点了应用自己的菜单 */
export function sendMicroAppMenu(name: string, value: string): void {
  const win = windows.get(name);
  if (win) sendToWindow(win, { type: 'menu', value });
}

/** 外部应用当前所在页面的地址；普通应用为空 */
export function microAppPageUrl(name: string): string {
  const win = windows.get(name);
  return win?.info.external ? win.pageUrl : '';
}

/** 重新加载当前页：普通应用交给应用页网页换新 iframe，停在当前所在的页；外部应用整页重载（外部页面本来就停在当前页） */
export function reloadMicroAppPage(name: string): void {
  const win = windows.get(name);
  if (!win) return;
  if (win.info.external) reloadMicroApp(name);
  else sendToWindow(win, { type: 'reload' });
}

/** 整页重新加载应用页：普通应用即回到应用首页（回首页），外部应用重载当前页面 */
export function reloadMicroApp(name: string): void {
  const win = windows.get(name);
  if (!win) return;
  win.menus = [];
  win.capsule = defaultCapsule(win.info);
  win.nativeBack = false;
  win.indicator = true;
  win.overlay = 'hidden';
  win.loading = !win.info.external;
  notify();
  void win.app.webView.reload();
  void win.host?.webView.reload();
}

// UA 带系统主题，后端据此识别；跟着系统主题改
bridgeStore.subscribe((patch) => {
  if (!patch.themeName) return;
  for (const win of windows.values()) {
    for (const surface of [win.app, win.host]) {
      if (surface?.connection) void surface.webView.setUserAgentSuffix(userAgentSuffix(bridgeStore.themeName));
    }
  }
});
