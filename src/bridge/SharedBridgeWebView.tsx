import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { StyleSheet, type NativeSyntheticEvent } from 'react-native';
import type { WebViewProps } from 'react-native-webview';
import type { WebViewNavigation } from 'react-native-webview/lib/WebViewTypes';

import { getSharedWebView, MAIN_WEBVIEW_ID, SharedWebViewHost } from '../../modules/shared-webview';
import { registerMainLayer } from '../features/shared-webview/coordinator';
import {
  userAgentSuffix,
  type BridgeWebViewHandle,
  type BridgeWebViewProps,
  type WebViewController,
} from './BridgeWebView';
import type { PageHandle } from './pages';
import { connectSharedBridge, type SharedBridgeConnection } from './sharedBridge';
import { useThemeName } from './hooks';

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

/**
 * 主页面 WebView 版的 BridgeWebView：对外接口（ref.page / ref.webview、事件 props）一致，
 * WebView 由原生模块 DooTaskSharedWebView 常驻持有（id main），这里只渲染占位并转接事件。
 * 同一时间只能有一个实例。未支持的 WebView props 会被忽略。
 */
export const SharedBridgeWebView = forwardRef<BridgeWebViewHandle, SharedBridgeWebViewProps>(function SharedBridgeWebView(
  { info, url, onPage, onCreateTarget, style, hostId = 'main', ...rest },
  ref,
) {
  const [webView] = useState(() => getSharedWebView(MAIN_WEBVIEW_ID));
  if (!webView || !SharedWebViewHost) throw new Error('当前安装包不含 DooTaskSharedWebView 原生模块');
  const Host = SharedWebViewHost;
  const connectionRef = useRef<SharedBridgeConnection | null>(null);
  const pageRef = useRef<PageHandle | null>(null);
  const themeName = useThemeName();
  // 事件只登记一次，回调里读最新的 props
  const propsRef = useRef({ info, rest, onCreateTarget });
  propsRef.current = { info, rest, onCreateTarget };

  const controller = useRef<WebViewController>({
    reload: () => void webView.reload(),
    goBack: () => void webView.goBack(),
    goForward: () => void webView.goForward(),
    injectJavaScript: (js) => void webView.evaluate(js),
  }).current;

  useEffect(() => {
    const connection = connectSharedBridge(webView, info, {
      onLoadStart: (next) => propsRef.current.rest.onLoadStart?.(navigationEvent(next, true)),
      onLoadEnd: (current, success) => {
        const props = propsRef.current.rest;
        const event = navigationEvent(current, false);
        if (props.injectedJavaScript) void webView.evaluate(props.injectedJavaScript);
        if (success) props.onLoad?.(event);
        props.onLoadEnd?.(event);
      },
      onUrlChange: (current) => propsRef.current.rest.onNavigationStateChange?.(navigationEvent(current, false).nativeEvent),
      onOpenWindow: (targetUrl, page) => {
        const handler = propsRef.current.onCreateTarget;
        if (handler) handler(targetUrl, page);
        else page.invokeWindow('__onCreateTarget', targetUrl);
      },
    });
    connectionRef.current = connection;
    pageRef.current = connection.page;
    onPage?.(connection.page);
    return () => {
      connection.disconnect();
      connectionRef.current = null;
      pageRef.current = null;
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
    void webView.setUserAgentSuffix(userAgentSuffix(themeName));
  }, [webView, themeName]);

  // iOS 外观与键盘设置（Android 侧滚动开关由偏好脚本 CSS 处理，其余项不适用）
  const { contentInset, scrollEnabled = true, hideKeyboardAccessoryView = false, keyboardDisplayRequiresUserAction = true } = rest;
  const { top = 0, left = 0, bottom = 0, right = 0 } = contentInset ?? {};
  useEffect(() => {
    void webView.setContentInset?.({ top, left, bottom, right });
  }, [webView, top, left, bottom, right]);
  useEffect(() => {
    void webView.setScrollEnabled?.(scrollEnabled);
  }, [webView, scrollEnabled]);
  useEffect(() => {
    void webView.setHideKeyboardAccessoryView?.(hideKeyboardAccessoryView);
  }, [webView, hideKeyboardAccessoryView]);
  useEffect(() => {
    void webView.setKeyboardDisplayRequiresUserAction?.(keyboardDisplayRequiresUserAction);
  }, [webView, keyboardDisplayRequiresUserAction]);

  useEffect(() => {
    registerMainLayer(hostId, info.pageName);
    void webView.setActiveHost(hostId);
  }, [webView, hostId, info.pageName]);

  useEffect(() => {
    if (loadedUrl === url) return;
    loadedUrl = url;
    void connectionRef.current?.load(url);
  }, [url]);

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
