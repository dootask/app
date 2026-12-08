import { Platform } from 'react-native';

import { registerModule } from '../../dispatcher';
import { createSnapshot, getPageWebViewState, hideSnapshot, patchWebView, setPageUrl } from './state';

registerModule('webview', {
  setUrl(page, url: unknown) {
    return setPageUrl(page, url);
  },

  createSnapshot,

  showSnapshot(page) {
    const state = getPageWebViewState(page);
    if (state.values.snapshotUri) {
      if (!state.values.snapshotVisible) console.info('[bridge/webview] showSnapshot', { pageName: page.pageName });
      patchWebView(page, { snapshotVisible: true });
    }
  },

  hideSnapshot,

  setHapticBackEnabled(page, enabled: unknown) {
    if (Platform.OS !== 'android') return;
    patchWebView(page, { hapticBackEnabled: !!enabled });
  },

  setDisabledUserLongClickSelect(page, disabled: unknown) {
    if (Platform.OS === 'android') patchWebView(page, { disabledUserLongClickSelect: !!disabled });
  },

  setScrollEnabled(page, enabled: unknown) {
    patchWebView(page, { scrollEnabled: !!enabled });
  },

  // 新壳扩展：动态切换键盘避让（顶部搜索框聚焦时关闭，避免底部菜单栏被键盘顶上来）
  setKeyboardAvoid(page, enabled: unknown) {
    patchWebView(page, { keyboardAvoid: enabled !== false });
  },
});
