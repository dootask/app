import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';
import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';

/** park 占位：放在根布局最底层，WebView 没有目标页面时停在这里（处于窗口内，被页面盖住） */
export const PARK_HOST_ID = '__park__';

/** 消息通道：bridge = window.ReactNativeWebView（eeui 桥），shell = window.SharedWebView（壳导航协议） */
export type SharedWebViewChannel = 'bridge' | 'shell';

export interface SharedWebViewEvents {
  onMessage: (event: { data: string; channel: SharedWebViewChannel }) => void;
  /** 主框架开始加载新文档（不含 pushState / hash 跳转） */
  onLoadStart: (event: { url: string | null }) => void;
  onLoadEnd: (event: { url: string | null; success: boolean }) => void;
  /** 地址变化，含 pushState / hash 跳转 */
  onUrlChange: (event: { url: string | null }) => void;
  /** target=_blank / window.open，WebView 不新开窗口 */
  onOpenWindow: (event: { targetUrl: string }) => void;
  onAttach: (event: { hostId: string }) => void;
}

export interface SharedWebViewState {
  created: boolean;
  activeHostId: string | null;
  attachedHostId: string | null;
  hosts: string[];
}

export interface SharedWebViewModule {
  load(url: string): Promise<void>;
  loadHtml(html: string, baseUrl: string | null): Promise<void>;
  evaluate(js: string): Promise<void>;
  /** UA 追加的后缀（后端据此识别 App），拼在系统默认 UA 之后 */
  setUserAgentSuffix(suffix: string): Promise<void>;
  /** 文档开始脚本（仅主框架），对之后开始加载的文档生效；传 null 清除 */
  setDocumentStartScript(js: string | null): Promise<void>;
  /** 以下四项仅 iOS：滚动区内容 inset、禁止手势滚动、隐藏键盘工具条、允许网页 focus() 直接弹键盘 */
  setContentInset?(inset: { top?: number; left?: number; bottom?: number; right?: number }): Promise<void>;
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
  addListener<K extends keyof SharedWebViewEvents>(name: K, listener: SharedWebViewEvents[K]): { remove(): void };
}

export interface SharedWebViewHostProps extends ViewProps {
  hostId: string;
}

// 旧安装包没有此原生模块，返回 null 由调用方降级，避免直接崩溃
export function getSharedWebViewModule(): SharedWebViewModule | null {
  return requireOptionalNativeModule<SharedWebViewModule>('DooTaskSharedWebView');
}

/** 占位组件；旧安装包没有原生模块时为 null，调用方需降级 */
export const SharedWebViewHost: ComponentType<SharedWebViewHostProps> | null = getSharedWebViewModule()
  ? requireNativeViewManager<SharedWebViewHostProps>('DooTaskSharedWebView')
  : null;
