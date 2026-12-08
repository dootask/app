import { Platform } from 'react-native';

import type { SharedWebView } from '../../modules/shared-webview';
import { DEV_WEB_URL, LOCAL_WEB_ORIGIN } from '../config';
import { ensureWebServer } from '../native/webServer';
import { isHashOnlyChange, toSource } from './BridgeWebView';
import { dispatchCall } from './dispatcher';
import { getPageWebViewState, hideSnapshot } from './modules/webview/state';
import { buildSnapshot, getInjectedScript, registerPage, unregisterPage, type PageHandle } from './pages';
import { parseBridgeCall } from './protocol';
import type { PageInfo } from './protocol';

import './modules';

const MAX_LOCAL_LOAD_RETRIES = 3;
const LOCAL_RETRY_BASE_MS = 500;

function isLoopbackUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

function isLocalWebUrl(url: string | null | undefined): url is string {
  if (!url || DEV_WEB_URL) return false;
  return url.startsWith(LOCAL_WEB_ORIGIN) || url.startsWith('http://127.0.0.1:');
}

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
  let lastTargetUrl = info.url;
  let disposed = false;
  let recovering = false;
  let retryCount = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const loadWithScript = async (url: string) => {
    lastTargetUrl = url;
    await webView.setDocumentStartScript(script());
    if (disposed) return;
    const source = toSource(url);
    await ('html' in source ? webView.loadHtml(source.html, null) : webView.load(source.uri));
  };

  /** 确保本地 HTTP 服务已就绪再重载，解决 iOS 后台久置同时回收 WebContent 进程与 NWListener 导致的竞态失败 */
  const recoverLocalWebView = async (target: string, reason: string) => {
    if (disposed || recovering) return;
    recovering = true;
    try {
      if (isLocalWebUrl(target)) {
        await ensureWebServer();
      }
      if (disposed) return;
      console.warn('[shared-bridge] 恢复加载 WebView', { pageName: info.pageName, reason, target });
      await loadWithScript(target);
    } catch (error) {
      console.warn('[shared-bridge] 恢复加载失败', { pageName: info.pageName, reason, target, error });
    } finally {
      recovering = false;
    }
  };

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
      if (loadingUrl && loadingUrl !== 'about:blank') lastTargetUrl = loadingUrl;
      if (!isHashOnlyChange(prev, loadingUrl)) void webView.setDocumentStartScript(script());
      handlers.onLoadStart?.(url);
    }),
    webView.addListener('onLoadEnd', ({ url, success }) => {
      if (success) {
        retryCount = 0;
        clearTimeout(retryTimer);
        // 页面加载完成后用最新快照重置一次，覆盖启动脚本注入时可能过期的数据
        void webView.evaluate(`window.__eeuiBridge&&window.__eeuiBridge.reset(${JSON.stringify(buildSnapshot(info))});true;`);
      } else {
        const target = url || lastTargetUrl;
        console.warn('[shared-bridge] 页面加载失败', { pageName: info.pageName, url: target, retryCount });
        if (isLocalWebUrl(target) && retryCount < MAX_LOCAL_LOAD_RETRIES) {
          const delay = LOCAL_RETRY_BASE_MS * 2 ** retryCount;
          retryCount += 1;
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            void recoverLocalWebView(target, `load-retry-${retryCount}`);
          }, delay);
        }
      }
      handlers.onLoadEnd?.(url, success);
    }),
    webView.addListener('onUrlChange', ({ url }) => {
      if (url && url !== 'about:blank') lastTargetUrl = url;
      handlers.onUrlChange?.(url);
    }),
    webView.addListener('onOpenWindow', ({ targetUrl }) => {
      if (!targetUrl) return;
      if (handlers.onOpenWindow) handlers.onOpenWindow(targetUrl, page);
      else page.invokeWindow('__onCreateTarget', targetUrl);
    }),
    webView.addListener('onProcessTerminate', ({ url, activeHostId, attachedHostId }) => {
      const target = url || lastTargetUrl;
      console.warn('[shared-bridge] 渲染进程终止', { pageName: info.pageName, url: target, activeHostId, attachedHostId });
      // 进程被系统回收后清掉旧快照，避免重载过程或失败时一直盖在首页上
      hideSnapshot(page);
      // Android 侧在原生 onRenderProcessGone 已重建并加载；iOS 本地/回环地址由原生委托此处先确认本地服务就绪后再加载
      if (Platform.OS === 'ios' && isLoopbackUrl(target)) {
        clearTimeout(retryTimer);
        retryCount = 0;
        void recoverLocalWebView(target, 'process-terminate');
      }
    }),
  ];

  return {
    page,
    load: loadWithScript,
    disconnect() {
      disposed = true;
      clearTimeout(retryTimer);
      subs.forEach((sub) => sub.remove());
      state?.listeners.delete(applyNativePreferences);
      unregisterPage(info.pageName);
    },
  };
}
