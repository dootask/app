import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { BackHandler, StyleSheet } from 'react-native';

import { SharedWebViewHost as Host } from '../../modules/shared-webview';
import { handleBackPress } from '../bridge/navigation';
import {
  cancelCloseH5Layer,
  getMainPage,
  isOverlayLayerDone,
  isTopLayerAtBottom,
  scheduleCloseH5Layer,
  subscribeLayers,
} from '../features/shared-webview/coordinator';
import { KeyboardInset } from '../native';
import { useColors } from '../ui/tokens';

/**
 * 原生页上面叠的 H5 层（如在会话里打开项目、微应用）：与主页面一样全屏显示网页，推入前 WebView 已在 park 上打开内容。
 * 返回先交网页层内处理，到底时退出本层；为微应用叠的层在微应用关掉后自动退出。
 */
export default function WebLayerPage() {
  const { hostId } = useLocalSearchParams<{ hostId: string }>();
  const colors = useColors();
  const [atBottom, setAtBottom] = useState(isTopLayerAtBottom);
  const [done, setDone] = useState(() => isOverlayLayerDone(hostId));
  const [focused, setFocused] = useState(true);

  // 以卸载判定出栈，协调器据此把 WebView 换回下层
  useEffect(() => {
    cancelCloseH5Layer(hostId);
    return () => scheduleCloseH5Layer(hostId);
  }, [hostId]);

  useEffect(() => subscribeLayers(() => {
    setAtBottom(isTopLayerAtBottom());
    setDone(isOverlayLayerDone(hostId));
  }), [hostId]);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    const sub = BackHandler.addEventListener('hardwareBackPress', () => handleBackPress(getMainPage()));
    return () => {
      setFocused(false);
      sub.remove();
    };
  }, []));

  // 被原生页盖着时（如从微应用里打开了会话）等回到本层再退
  useEffect(() => {
    if (done && focused && router.canGoBack()) router.back();
  }, [done, focused]);

  if (!Host) return null;
  return (
    <KeyboardInset edgeToEdge style={[styles.page, { backgroundColor: colors.surface }]}>
      {/* iOS 侧滑：层内还能后退或有弹窗时交给网页，到底才由原生退出本层 */}
      <Stack.Screen options={{ gestureEnabled: atBottom }} />
      <Host hostId={hostId} style={styles.page} />
    </KeyboardInset>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
});
