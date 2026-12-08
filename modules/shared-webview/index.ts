import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';
import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';

/** park 占位：放在根布局最底层，WebView 没有目标页面时停在这里（处于窗口内，被页面盖住），可同时停多个 */
export const PARK_HOST_ID = '__park__';

/** 主页面的 WebView */
export const MAIN_WEBVIEW_ID = 'main';

/**
 * 消息通道：bridge = window.ReactNativeWebView（eeui 桥），shell = window.SharedWebView（壳通道），
 * host = window.__dootaskHost（外部应用通道，只收顶层页面、登记范围内 origin 发来的，带 origin）
 */
export type SharedWebViewChannel = 'bridge' | 'shell' | 'host';

export interface SharedWebViewEvents {
  onMessage: (event: { data: string; channel: SharedWebViewChannel; origin?: string }) => void;
  /** 主框架开始加载新文档（不含 pushState / hash 跳转） */
  onLoadStart: (event: { url: string | null }) => void;
  onLoadEnd: (event: { url: string | null; success: boolean }) => void;
  /** 地址变化，含 pushState / hash 跳转 */
  onUrlChange: (event: { url: string | null }) => void;
  /** target=_blank / window.open，WebView 不新开窗口 */
  onOpenWindow: (event: { targetUrl: string }) => void;
  onAttach: (event: { hostId: string }) => void;
  /** 渲染进程被系统回收（iOS WebContent / Android RenderProcess） */
  onProcessTerminate: (event: { url: string | null; activeHostId?: string | null; attachedHostId?: string | null }) => void;
}

export interface SharedWebViewState {
  created: boolean;
  activeHostId: string | null;
  attachedHostId: string | null;
  hosts: string[];
}

export interface SharedWebViewOptions {
  /** eeui 桥和壳通道（内置网页用），默认开；外部页面不给 */
  bridge?: boolean;
  /** 外部应用通道 window.__dootaskHost 的 origin 范围（如 https://crm.example.com），不传不开 */
  hostOrigins?: string[];
}

type Inset = { top?: number; left?: number; bottom?: number; right?: number };

/** 绑定到一个 id 的 WebView；没有 create 过的 id 第一次用到时按默认选项创建 */
export interface SharedWebView {
  readonly id: string;
  /** 按选项创建（已存在时不变），要在其他调用之前 */
  create(options: SharedWebViewOptions): Promise<void>;
  /** 销毁 WebView（关闭应用时） */
  destroy(): Promise<void>;
  load(url: string): Promise<void>;
  loadHtml(html: string, baseUrl: string | null): Promise<void>;
  evaluate(js: string): Promise<void>;
  /** UA 追加的后缀（后端据此识别 App），拼在系统默认 UA 之后 */
  setUserAgentSuffix(suffix: string): Promise<void>;
  /** 文档开始脚本（仅主框架），对之后开始加载的文档生效；传 null 清除 */
  setDocumentStartScript(js: string | null): Promise<void>;
  /** 以下四项仅 iOS：滚动区内容 inset、禁止手势滚动、隐藏键盘工具条、允许网页 focus() 直接弹键盘 */
  setContentInset?(inset: Inset): Promise<void>;
  setScrollEnabled?(enabled: boolean): Promise<void>;
  setHideKeyboardAccessoryView?(hidden: boolean): Promise<void>;
  setKeyboardDisplayRequiresUserAction?(required: boolean): Promise<void>;
  /** 以下两项仅 Android：消费原生长按以禁止内容选择（含跨域 iframe）、长按振动 */
  setLongClickSelectDisabled?(disabled: boolean): Promise<void>;
  setHapticFeedbackEnabled?(enabled: boolean): Promise<void>;
  reload(): Promise<void>;
  goBack(): Promise<void>;
  goForward(): Promise<void>;
  /** 指定 WebView 要挂的占位；占位未注册时先停在 park，占位注册时立即挂上 */
  setActiveHost(hostId: string): Promise<void>;
  getState(): Promise<SharedWebViewState>;
  /** 只收这个 WebView 的事件 */
  addListener<K extends keyof SharedWebViewEvents>(name: K, listener: SharedWebViewEvents[K]): { remove(): void };
}

type Optional = 'setContentInset' | 'setScrollEnabled' | 'setHideKeyboardAccessoryView' | 'setKeyboardDisplayRequiresUserAction'
  | 'setLongClickSelectDisabled' | 'setHapticFeedbackEnabled';
type Bound = Exclude<keyof SharedWebView, 'id' | 'addListener'>;

/** 原生模块：每个方法第一个参数是 id，事件都带 id */
type NativeModule = {
  [K in Bound]-?: (id: string, ...args: Parameters<NonNullable<SharedWebView[K]>>) => Promise<never>;
} & {
  addListener(name: keyof SharedWebViewEvents, listener: (event: { id: string }) => void): { remove(): void };
};

// 旧安装包没有此原生模块，返回 null 由调用方降级，避免直接崩溃
const native = requireOptionalNativeModule<NativeModule>('DooTaskSharedWebView');

const BOUND: Bound[] = [
  'create', 'destroy', 'load', 'loadHtml', 'evaluate', 'setUserAgentSuffix', 'setDocumentStartScript',
  'reload', 'goBack', 'goForward', 'setActiveHost', 'getState',
];
const OPTIONAL: Optional[] = [
  'setContentInset', 'setScrollEnabled', 'setHideKeyboardAccessoryView', 'setKeyboardDisplayRequiresUserAction',
  'setLongClickSelectDisabled', 'setHapticFeedbackEnabled',
];

// 句柄只绑定 id、不持有状态，destroy 后同 id 再用照样有效
const handles = new Map<string, SharedWebView>();

/** 取 id 对应的 WebView；旧安装包没有原生模块时为 null */
export function getSharedWebView(id: string): SharedWebView | null {
  if (!native) return null;
  const cached = handles.get(id);
  if (cached) return cached;
  const handle: Record<string, unknown> = {
    id,
    addListener: (name: keyof SharedWebViewEvents, listener: (event: never) => void) =>
      native.addListener(name, (event) => {
        if (event.id === id) listener(event as never);
      }),
  };
  for (const name of [...BOUND, ...OPTIONAL]) {
    // 只在一端实现的方法在另一端不存在
    if (typeof native[name] !== 'function') continue;
    handle[name] = (...args: unknown[]) => (native[name] as (...rest: unknown[]) => Promise<never>)(id, ...args);
  }
  const created = handle as unknown as SharedWebView;
  handles.set(id, created);
  return created;
}

export interface SharedWebViewHostProps extends ViewProps {
  hostId: string;
}

/** 占位组件；旧安装包没有原生模块时为 null，调用方需降级 */
export const SharedWebViewHost: ComponentType<SharedWebViewHostProps> | null = native
  ? requireNativeViewManager<SharedWebViewHostProps>('DooTaskSharedWebView')
  : null;
