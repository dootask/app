import { Platform } from 'react-native';

import type { SharedWebView } from '../../modules/shared-webview';
import { isHashOnlyChange, toSource } from './BridgeWebView';
import { dispatchCall } from './dispatcher';
import { getPageWebViewState } from './modules/webview/state';
import { buildSnapshot, getInjectedScript, registerPage, unregisterPage, type PageHandle } from './pages';
import { parseBridgeCall } from './protocol';
import type { PageInfo } from './protocol';

import './modules';

export interface SharedBridgeHandlers {
  /** 启动脚本里 eeui 桥之后追加的脚本 */
  extraScript?: string;
  onLoadStart?(url: string | null): void;
  onLoadEnd?(url: string | null, success: boolean): void;
  onUrlChange?(url: string | null): void;
  /** target=_blank / window.open；不传时交给网页的 __onCreateTarget */
  onOpenWindow?(url: string, page: PageHandle): void;
}

export interface SharedBridgeConnection {
  readonly page: PageHandle;
  /** 写好启动脚本后加载，保证首个文档就有 eeui 桥 */
  load(url: string): Promise<void>;
  disconnect(): void;
}

/**
 * 把常驻 WebView 接上 eeui 桥：登记桥接页面、转发桥接调用、新文档开始时刷新启动脚本、加载完用最新快照重置。
 * 主页面（SharedBridgeWebView）和应用窗口的 WebView 共用；handlers 里的回调随时读调用方最新的值
 */
export function connectSharedBridge(webView: SharedWebView, info: PageInfo, handlers: SharedBridgeHandlers = {}): SharedBridgeConnection {
  const page = registerPage(info, (js) => void webView.evaluate(js));
  const script = () => getInjectedScript(info) + (handlers.extraScript ?? '');

  // Android 长按选择与振动开关由 webview 桥模块写入页面状态，同步给原生 WebView
  const state = Platform.OS === 'android' ? getPageWebViewState(page) : undefined;
  const applyNativePreferences = () => {
    if (!state) return;
    void webView.setLongClickSelectDisabled?.(state.values.disabledUserLongClickSelect);
    void webView.setHapticFeedbackEnabled?.(state.values.hapticBackEnabled ?? true);
  };
  state?.listeners.add(applyNativePreferences);
  applyNativePreferences();

  let loadingUrl = '';
  const subs = [
    webView.addListener('onMessage', ({ data, channel }) => {
      if (channel !== 'bridge') return;
      const call = parseBridgeCall(data);
      if (call) dispatchCall(page, call);
    }),
    webView.addListener('onLoadStart', ({ url }) => {
      // 启动脚本带快照，只在开始加载新文档时刷新，对齐 BridgeWebView
      const prev = loadingUrl;
      loadingUrl = url ?? '';
      if (!isHashOnlyChange(prev, loadingUrl)) void webView.setDocumentStartScript(script());
      handlers.onLoadStart?.(url);
    }),
    webView.addListener('onLoadEnd', ({ url, success }) => {
      // 页面加载完成后用最新快照重置一次，覆盖启动脚本注入时可能过期的数据
      void webView.evaluate(`window.__eeuiBridge&&window.__eeuiBridge.reset(${JSON.stringify(buildSnapshot(info))});true;`);
      handlers.onLoadEnd?.(url, success);
    }),
    webView.addListener('onUrlChange', ({ url }) => handlers.onUrlChange?.(url)),
    webView.addListener('onOpenWindow', ({ targetUrl }) => {
      if (!targetUrl) return;
      if (handlers.onOpenWindow) handlers.onOpenWindow(targetUrl, page);
      else page.invokeWindow('__onCreateTarget', targetUrl);
    }),
  ];

  return {
    page,
    async load(url) {
      await webView.setDocumentStartScript(script());
      const source = toSource(url);
      await ('html' in source ? webView.loadHtml(source.html, null) : webView.load(source.uri));
    },
    disconnect() {
      subs.forEach((sub) => sub.remove());
      state?.listeners.delete(applyNativePreferences);
      unregisterPage(info.pageName);
    },
  };
}
