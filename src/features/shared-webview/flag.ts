import { getSharedWebViewModule } from '../../../modules/shared-webview';

/**
 * 主页面是否改用共享 WebView（SharedBridgeWebView）
 *
 * 需安装包含原生模块；开发期默认开，EXPO_PUBLIC_SHARED_WEBVIEW=0 可关回 BridgeWebView。正式包暂不开启。
 */
export const SHARED_WEBVIEW_MAIN =
  __DEV__ && process.env.EXPO_PUBLIC_SHARED_WEBVIEW !== '0' && getSharedWebViewModule() !== null;
