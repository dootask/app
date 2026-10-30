import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Platform, StyleSheet, type NativeSyntheticEvent } from 'react-native';
import type { WebViewProps } from 'react-native-webview';
import type { WebViewNavigation } from 'react-native-webview/lib/WebViewTypes';

import { getSharedWebViewModule, SharedWebViewHost, type SharedWebViewModule } from '../../modules/shared-webview';
import { registerMainLayer } from '../features/shared-webview/coordinator';
import {
  isHashOnlyChange,
  toSource,
  userAgentSuffix,
  type BridgeWebViewHandle,
  type BridgeWebViewProps,
  type WebViewController,
} from './BridgeWebView';
import { dispatchCall } from './dispatcher';
import { getPageWebViewState } from './modules/webview/state';
import { buildSnapshot, getInjectedScript, registerPage, unregisterPage, type PageHandle } from './pages';
import { parseBridgeCall } from './protocol';
import { useThemeName } from './hooks';

import './modules';

export interface SharedBridgeWebViewProps extends BridgeWebViewProps {
  /** 占位 id，同时作为协调器里的根层 */
  hostId?: string;
}

type NavigationEvent = NativeSyntheticEvent<WebViewNavigation>;

// WebView 常驻原生侧，已加载的地址也要跨组件挂载保留，开发模式重新挂载时不重复加载
let loadedUrl: string | null = null;

function navigationEvent(url: string | null, loading: boolean): NavigationEvent {
  return { nativeEvent: { url: url ?? '', loading, title: '', canGoBack: false, canGoForward: false, lockIdentifier: 0, navigationType: 'other' } } as unknown as NavigationEvent;
}

function load(mod: SharedWebViewModule, url: string) {
  const source = toSource(url);
  return 'html' in source ? mod.loadHtml(source.html, null) : mod.load(source.uri);
}

/**
 * 共享 WebView 版的 BridgeWebView：对外接口（ref.page / ref.webview、事件 props）一致，
 * WebView 由原生模块 DooTaskSharedWebView 常驻持有，这里只渲染占位并转接事件。
 * 暂只用于主页面，同一时间只能有一个实例。未支持的 WebView props 会被忽略。
 */
export const SharedBridgeWebView = forwardRef<BridgeWebViewHandle, SharedBridgeWebViewProps>(function SharedBridgeWebView(
  { info, url, onPage, onCreateTarget, style, hostId = 'main', ...rest },
  ref,
) {
  const mod = getSharedWebViewModule();
  if (!mod || !SharedWebViewHost) throw new Error('当前安装包不含 DooTaskSharedWebView 原生模块');
  const Host = SharedWebViewHost;
  const pageRef = useRef<PageHandle | null>(null);
  const themeName = useThemeName();
  // 事件监听只注册一次，回调里读最新的 props
  const propsRef = useRef({ info, rest, onCreateTarget });
  propsRef.current = { info, rest, onCreateTarget };

  const controller = useRef<WebViewController>({
    reload: () => void mod.reload(),
    goBack: () => void mod.goBack(),
    goForward: () => void mod.goForward(),
    injectJavaScript: (js) => void mod.evaluate(js),
  }).current;

  useEffect(() => {
    const page = registerPage(info, (js) => void mod.evaluate(js));
    pageRef.current = page;
    // Android 长按选择与振动开关由 webview 桥模块写入页面状态，同步给原生 WebView
    const state = Platform.OS === 'android' ? getPageWebViewState(page) : undefined;
    const applyNativePreferences = () => {
      if (!state) return;
      void mod.setLongClickSelectDisabled?.(state.values.disabledUserLongClickSelect);
      void mod.setHapticFeedbackEnabled?.(state.values.hapticBackEnabled ?? true);
    };
    state?.listeners.add(applyNativePreferences);
    applyNativePreferences();
    onPage?.(page);
    return () => {
      state?.listeners.delete(applyNativePreferences);
      pageRef.current = null;
      unregisterPage(info.pageName);
    };
    // 页面身份只由 pageName 决定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.pageName]);

  useImperativeHandle(
    ref,
    () => ({
      get page() {
        return pageRef.current;
      },
      get webview() {
        return controller;
      },
    }),
    [controller],
  );

  useEffect(() => {
    let loadingUrl = '';
    const subs = [
      mod.addListener('onMessage', ({ data, channel }) => {
        if (channel !== 'bridge') return;
        const call = parseBridgeCall(data);
        const page = pageRef.current;
        if (call && page) dispatchCall(page, call);
      }),
      mod.addListener('onLoadStart', ({ url: next }) => {
        // 启动脚本带快照，只在开始加载新文档时刷新，对齐 BridgeWebView
        const prev = loadingUrl;
        loadingUrl = next ?? '';
        if (!isHashOnlyChange(prev, loadingUrl)) void mod.setDocumentStartScript(getInjectedScript(propsRef.current.info));
        propsRef.current.rest.onLoadStart?.(navigationEvent(next, true));
      }),
      mod.addListener('onLoadEnd', ({ url: current, success }) => {
        const { info: pageInfo, rest: props } = propsRef.current;
        const event = navigationEvent(current, false);
        if (props.injectedJavaScript) void mod.evaluate(props.injectedJavaScript);
        if (success) props.onLoad?.(event);
        // 页面加载完成后用最新快照重置一次，覆盖启动脚本注入时可能过期的数据
        void mod.evaluate(`window.__eeuiBridge&&window.__eeuiBridge.reset(${JSON.stringify(buildSnapshot(pageInfo))});true;`);
        props.onLoadEnd?.(event);
      }),
      mod.addListener('onUrlChange', ({ url: current }) => {
        propsRef.current.rest.onNavigationStateChange?.(navigationEvent(current, false).nativeEvent);
      }),
      mod.addListener('onOpenWindow', ({ targetUrl }) => {
        const page = pageRef.current;
        if (!targetUrl || !page) return;
        const handler = propsRef.current.onCreateTarget;
        if (handler) handler(targetUrl, page);
        else page.invokeWindow('__onCreateTarget', targetUrl);
      }),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, [mod]);

  useEffect(() => {
    void mod.setUserAgentSuffix(userAgentSuffix(themeName));
  }, [mod, themeName]);

  // iOS 外观与键盘设置（Android 侧滚动开关由偏好脚本 CSS 处理，其余项不适用）
  const { contentInset, scrollEnabled = true, hideKeyboardAccessoryView = false, keyboardDisplayRequiresUserAction = true } = rest;
  const { top = 0, left = 0, bottom = 0, right = 0 } = contentInset ?? {};
  useEffect(() => {
    void mod.setContentInset?.({ top, left, bottom, right });
  }, [mod, top, left, bottom, right]);
  useEffect(() => {
    void mod.setScrollEnabled?.(scrollEnabled);
  }, [mod, scrollEnabled]);
  useEffect(() => {
    void mod.setHideKeyboardAccessoryView?.(hideKeyboardAccessoryView);
  }, [mod, hideKeyboardAccessoryView]);
  useEffect(() => {
    void mod.setKeyboardDisplayRequiresUserAction?.(keyboardDisplayRequiresUserAction);
  }, [mod, keyboardDisplayRequiresUserAction]);

  useEffect(() => {
    registerMainLayer(hostId, info.pageName);
    void mod.setActiveHost(hostId);
  }, [mod, hostId, info.pageName]);

  useEffect(() => {
    if (loadedUrl === url) return;
    loadedUrl = url;
    // 首次加载前写入启动脚本，保证首个文档就有 eeui 桥
    void mod.setDocumentStartScript(getInjectedScript(propsRef.current.info)).then(() => load(mod, url));
  }, [mod, url]);

  return (
    <Host
      hostId={hostId}
      style={[styles.webview, { backgroundColor: themeName === 'dark' ? '#131313' : '#ffffff' }, style as WebViewProps['containerStyle']]}
    />
  );
});

const styles = StyleSheet.create({
  webview: {
    flex: 1,
  },
});
