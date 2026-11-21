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
 * 应用窗口（docs/microapp-window/plan.md）：每个打开的应用一个独立 WebView，挂在 /micro-app（整页）或 /micro-app-sheet（半屏）上
 * - 普通应用：WebView 加载内置网页 #/single/apps/:name，接 eeui 桥，网页经 SharedWebView 通道和这里说话
 * - 外部应用：WebView 直接加载外部地址（登记了 SDK 的开 __dootaskHost 通道），上面叠宿主 WebView（#/single/apps-inject/:name）跑协议会话
 * - 页面出栈时按 pending 决定：浮窗（WebView 停 park 继续跑）、换打开方式（压另一种页）、否则关闭（销毁 WebView）
 * 打开的应用是应用级状态，不属于某个页面
 */

export type Presentation = 'page' | 'sheet';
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
  presentation: Presentation;
  background: { light: string; dark: string };
}

export interface CapsuleMenu {
  label: string;
  value: string;
}

export interface MicroAppWindow {
  readonly name: string;
  info: MicroAppInfo;
  presentation: Presentation;
  /** 应用自己的胶囊菜单 */
  menus: CapsuleMenu[];
  /** 应用登记了关闭询问 */
  beforeClose: boolean;
  /** 外部应用宿主层的显示方式 */
  overlay: OverlayMode;
  floating: boolean;
  floatedAt: number;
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
  /** 页面出栈后做什么 */
  pending: 'float' | 'switch' | null;
  /** 页面登记的退出方法（整页返回、半屏滑出） */
  dismiss: (() => void) | null;
  subs: { remove(): void }[];
}

export const MAX_FLOATING = 5;

const windows = new Map<string, WindowState>();
/** 正在创建的（创建要等原生），连点两次不建两个 */
const creating = new Set<string>();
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

/** 浮窗中的应用，最近浮起的在前 */
export function floatingMicroApps(): MicroAppWindow[] {
  return [...windows.values()].filter((win) => win.floating).sort((a, b) => b.floatedAt - a.floatedAt);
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
  // 默认 WebView 在导航栏下、底部安全区上，网页不用再让出安全区；沉浸式整页由应用页改（setMicroAppSafeArea）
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
    name, info, presentation: info.presentation, menus: [], beforeClose: false, overlay: 'hidden', floating: false, floatedAt: 0, loading: !info.external,
    app, host, shown: false, pending: null, dismiss: null, subs: [],
  };
  // 普通应用的网页、外部应用的宿主层经 SharedWebView 通道发来窗口消息
  const windowPage = host ?? app;
  win.subs.push(windowPage.webView.addListener('onMessage', ({ data, channel }) => {
    if (channel === 'shell') handleWindowMessage(win, data);
  }));
  if (info.external) {
    // 外部页面里点开的新窗口留在本页打开
    win.subs.push(app.webView.addListener('onOpenWindow', ({ targetUrl }) => void app.webView.load(targetUrl)));
  }
  if (host) {
    // 外部页面的协议消息（原生已只收登记范围内 origin 的主框架）交给宿主层
    win.subs.push(app.webView.addListener('onMessage', ({ data, channel }) => {
      if (channel === 'host') sendToWindow(host, { type: 'appMessage', data });
    }));
  }
  windows.set(name, win);
  return win;
}

function sendToWindow(surface: Surface, message: Record<string, unknown>) {
  void surface.webView.evaluate(`window.__appWindowReceive&&window.__appWindowReceive(${JSON.stringify(message)});true;`);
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
    case 'beforeClose':
      win.beforeClose = !!msg.enabled;
      notify();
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
  router.push({ pathname: win.presentation === 'page' ? '/micro-app' : '/micro-app-sheet', params: { name: win.name } });
}

/** 主页面网页打开应用（shellOpenMicroApp）：已打开的换上新配置，浮窗中的恢复，没显示的压页 */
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
    if (win.info.external) void win.app.webView.load(info.url);
    else void win.app.webView.reload();
    void win.host?.webView.reload();
  }
  notify();
  if (win.floating) {
    restoreMicroApp(win.name);
  } else if (win.shown) {
    // 应用页上面压了别的页（如应用里打开的任务）：回到应用页
    router.dismissTo({ pathname: win.presentation === 'page' ? '/micro-app' : '/micro-app-sheet', params: { name: win.name } });
  } else {
    pushPage(win);
  }
}

/** 应用页挂载：WebView 挂到页面的占位上，登记退出方法；返回卸载时调用的函数 */
export function attachMicroAppPage(name: string, dismiss: () => void): () => void {
  const win = windows.get(name);
  if (!win) return () => {};
  win.dismiss = dismiss;
  void win.app.webView.setActiveHost(appHostId(name));
  void win.host?.webView.setActiveHost(overlayHostId(name));
  return () => {
    if (win.dismiss === dismiss) win.dismiss = null;
    win.shown = false;
    const pending = win.pending;
    win.pending = null;
    if (pending === 'float') {
      parkWindow(win);
      win.floating = true;
      win.floatedAt = Date.now();
      limitFloating();
      notify();
    } else if (pending === 'switch') {
      parkWindow(win);
      pushPage(win);
    } else {
      destroyWindow(win);
    }
  };
}

function parkWindow(win: WindowState) {
  void win.app.webView.setActiveHost(PARK_HOST_ID);
  void win.host?.webView.setActiveHost(PARK_HOST_ID);
}

/** 浮窗超过上限时关掉最早的 */
function limitFloating() {
  const floating = floatingMicroApps();
  floating.slice(MAX_FLOATING).forEach((win) => {
    closeMicroApp(win.name);
    showToast(t('浮窗最多(*)个，已关闭「(*)」', MAX_FLOATING, win.info.title));
  });
}

function destroyWindow(win: WindowState) {
  if (windows.get(win.name) !== win) return;
  windows.delete(win.name);
  win.subs.forEach((sub) => sub.remove());
  for (const surface of [win.app, win.host]) {
    surface?.connection?.disconnect();
    void surface?.webView.destroy();
  }
  notify();
}

/** 直接关闭（问过应用了，或用户选了「关闭应用」） */
export function closeMicroApp(name: string): void {
  const win = windows.get(name);
  if (!win) return;
  win.pending = null;
  if (win.shown && win.dismiss) win.dismiss();
  else if (!win.shown) destroyWindow(win);
}

/** 用户要关（返回、胶囊「×」）：应用登记了询问时先问，应用回 close 才关 */
export function requestCloseMicroApp(name: string): void {
  const win = windows.get(name);
  if (!win) return;
  if (win.beforeClose) sendToWindow(win.host ?? win.app, { type: 'requestClose' });
  else closeMicroApp(name);
}

/** 浮窗：页面退出，WebView 停 park 继续跑 */
export function floatMicroApp(name: string): void {
  const win = windows.get(name);
  if (!win?.shown || !win.dismiss) return;
  win.pending = 'float';
  win.dismiss();
}

/** 点悬浮球恢复 */
export function restoreMicroApp(name: string): void {
  const win = windows.get(name);
  if (!win?.floating) return;
  win.floating = false;
  notify();
  pushPage(win);
}

/** 关掉所有浮窗 */
export function closeFloatingMicroApps(): void {
  floatingMicroApps().forEach((win) => closeMicroApp(win.name));
}

/** 胶囊里换打开方式：告诉应用和主页面（按应用记住），退出当前页后压另一种 */
export function switchMicroAppPresentation(name: string, presentation: Presentation): void {
  const win = windows.get(name);
  if (!win?.shown || !win.dismiss || win.presentation === presentation) return;
  win.presentation = presentation;
  win.pending = 'switch';
  sendToWindow(win.host ?? win.app, { type: 'presentation', value: presentation });
  sendToMain({ type: 'presentation', name, value: presentation });
  win.dismiss();
}

/**
 * 应用网页的安全区：沉浸式整页铺满屏幕，网页和应用自己让出上下安全区（传 insets）；其他时候没有（传 null）
 * 改完通知网页重取，网页再告诉应用（safe_area 事件）
 */
export function setMicroAppSafeArea(name: string, insets: EdgeInsets | null): void {
  const win = windows.get(name);
  if (!win) return;
  for (const surface of [win.app, win.host]) surface?.connection?.page.state.set(SAFE_AREA_KEY, insets ?? NO_SAFE_AREA);
  sendToWindow(win.host ?? win.app, { type: 'safeArea' });
}

/** 胶囊里点了应用自己的菜单 */
export function sendMicroAppMenu(name: string, value: string): void {
  const win = windows.get(name);
  if (win) sendToWindow(win.host ?? win.app, { type: 'menu', value });
}

/** 重新加载应用页 */
export function reloadMicroApp(name: string): void {
  const win = windows.get(name);
  if (!win) return;
  win.menus = [];
  win.beforeClose = false;
  win.overlay = 'hidden';
  win.loading = !win.info.external;
  notify();
  void win.app.webView.reload();
  void win.host?.webView.reload();
}

/** 普通应用网页的桥接页面（Android 返回键先交网页的返回链），外部应用为宿主层的 */
export function microAppBackPage(name: string) {
  const win = windows.get(name);
  if (!win) return undefined;
  if (win.host) return win.overlay === 'full' ? win.host.connection?.page : undefined;
  return win.app.connection?.page;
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
