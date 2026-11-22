import { router } from 'expo-router';
import type { EdgeInsets } from 'react-native-safe-area-context';

import { getSharedWebView, MAIN_WEBVIEW_ID, PARK_HOST_ID, type SharedWebView } from '../../../modules/shared-webview';
import { userAgentSuffix } from '../../bridge/BridgeWebView';
import { SAFE_AREA_KEY } from '../../bridge/modules/eeui/device';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { connectSharedBridge, type SharedBridgeConnection } from '../../bridge/sharedBridge';
import { bridgeStore } from '../../bridge/store';
import { MAIN_WEB_URL } from '../../config';
import { t } from '../../ui/i18n';

/**
 * 应用窗口（docs/microapp-window/plan.md）：每个打开的应用一个独立 WebView，挂在整页的 /micro-app 上
 * - 普通应用：WebView 加载内置网页 #/single/apps/:name，接 eeui 桥，网页经 SharedWebView 通道和这里说话
 * - 外部应用：WebView 直接加载外部地址（登记了 SDK 的开 __dootaskHost 通道），上面叠宿主 WebView（#/single/apps-inject/:name）跑协议会话
 * - 离开（原生返回、胶囊「×」）：页面出栈，WebView 停 park 继续跑，转到后台（最多 MAX_BACKGROUND 个，没有悬浮球，
 *   从应用中心等入口再打开时恢复）；胶囊「×」另让网页休眠
 * - 关闭（胶囊菜单「关闭应用」问过应用、应用自己 close()、后台满了挤掉）：页面出栈后销毁 WebView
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
  background: { light: string; dark: string };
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
  /** 原生返回交给网页（应用登记了 onNativeBack，或网页里开着弹层）；iOS 这时关掉系统侧滑 */
  nativeBack: boolean;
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
  /** 正在离开（等挤掉后台最早的），连点不重复 */
  leaving: boolean;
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

/** 打开着的应用（后台的、页面栈里的） */
export function openedMicroApps(): MicroAppWindow[] {
  return [...windows.values()];
}

/** 后台的应用，最近离开的在前 */
function parkedWindows(): WindowState[] {
  return [...windows.values()].filter((win) => win.parked).sort((a, b) => b.parkedAt - a.parkedAt);
}

/** 后台满了：iOS 系统侧滑离开没法撤回，这时改用自己的边缘手势（离开前先挤掉最早的） */
export function backgroundFull(): boolean {
  return parkedWindows().length >= MAX_BACKGROUND;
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
    name, info, menus: [], nativeBack: false, overlay: 'hidden', parked: false, parkedAt: 0, loading: !info.external,
    app, host, shown: false, closing: false, leaving: false, hibernated: false, dismiss: null, pageUrl: info.url, subs: [],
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
    case 'nativeBack':
      win.nativeBack = !!msg.enabled;
      notify();
      break;
    case 'leave':
      void leaveMicroApp(win.name, false);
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
    case 'command':
      if (typeof msg.name === 'string') sendToMain({ type: 'command', name: msg.name, arg: msg.arg });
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

/** 应用页挂载：WebView 挂到页面的占位上，登记退出方法；返回卸载时调用的函数（关闭的销毁，其他转到后台） */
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
    if (win.closing) {
      destroyWindow(win);
      return;
    }
    void win.app.webView.setActiveHost(PARK_HOST_ID);
    void win.host?.webView.setActiveHost(PARK_HOST_ID);
    win.parked = true;
    win.parkedAt = Date.now();
    // 离开前已挤过；不经 leaveMicroApp 出栈的（如页面栈被整个换掉）超出时直接关最早的
    parkedWindows().slice(MAX_BACKGROUND).forEach((old) => closeMicroApp(old.name));
    notify();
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
      // 网页那边没回（卡住、没加载完）：照样关
      settle(true);
      closeMicroApp(win.name);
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

/** 再转一个到后台前腾位置：满了从最早的开始问，拦住的跳过；都拦住返回 false */
async function makeRoom(win: WindowState): Promise<boolean> {
  const others = parkedWindows().filter((item) => item !== win);
  if (others.length < MAX_BACKGROUND) return true;
  for (const old of others.reverse()) {
    if (windows.get(old.name) === old && (await evict(old))) return true;
  }
  return false;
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

/** 原生返回（导航栏返回、Android 返回键、iOS 左边缘右滑）：交给网页时发 nativeBack，否则离开（不休眠） */
export function nativeBackMicroApp(name: string): void {
  const win = windows.get(name);
  if (!win?.shown) return;
  if (win.nativeBack && askable(win)) sendToWindow(win, { type: 'nativeBack' });
  else void leaveMicroApp(name, false);
}

/**
 * 离开：页面退出，WebView 停 park 转到后台，状态保留；hibernate 为真时网页休眠（胶囊「×」）
 * 后台满了先挤掉最早的，都挤不掉时提示，留在应用里
 */
export async function leaveMicroApp(name: string, hibernate: boolean): Promise<void> {
  const win = windows.get(name);
  if (!win?.shown || !win.dismiss || win.leaving) return;
  win.leaving = true;
  try {
    if (!(await makeRoom(win))) {
      showToast(t('已打开的应用已满，请先关闭不用的应用'));
      return;
    }
    // 等的时候应用关了或页面已经退了
    if (windows.get(name) !== win || !win.shown || !win.dismiss) return;
    if (hibernate && askable(win)) setHibernated(win, true);
    win.dismiss();
  } finally {
    win.leaving = false;
  }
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
  win.nativeBack = false;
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
