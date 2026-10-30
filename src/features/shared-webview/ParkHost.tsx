import { StyleSheet } from 'react-native';

import { PARK_HOST_ID, SharedWebViewHost as Host } from '../../../modules/shared-webview';

/**
 * 唯一 WebView 的停靠位：渲染在根布局 Stack 之前（层级最低，被页面完全盖住），但始终处于窗口内。
 * 原生栈会把被覆盖的页面移出窗口，WebView 挂在那里时渲染可能暂停；换层切路由前先停到这里。
 */
export function SharedWebViewParkHost() {
  if (!Host) return null;
  return <Host hostId={PARK_HOST_ID} style={StyleSheet.absoluteFill} pointerEvents="none" />;
}
