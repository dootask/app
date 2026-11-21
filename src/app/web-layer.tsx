import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { BackHandler, StyleSheet } from 'react-native';

import { SharedWebViewHost as Host } from '../../modules/shared-webview';
import { handleBackPress } from '../bridge/navigation';
import {
  cancelCloseH5Layer,
  getMainPage,
  isTopLayerAtBottom,
  scheduleCloseH5Layer,
  subscribeLayers,
} from '../features/shared-webview/coordinator';
import { KeyboardInset } from '../native';
import { useColors } from '../ui/tokens';

/**
 * 原生页上面叠的 H5 层（如在会话里打开项目）：与主页面一样全屏显示网页，推入前 WebView 已在 park 上打开内容。
 * 返回先交网页层内处理，到底时退出本层。
 */
export default function WebLayerPage() {
  const { hostId } = useLocalSearchParams<{ hostId: string }>();
  const colors = useColors();
  const [atBottom, setAtBottom] = useState(isTopLayerAtBottom);

  // 以卸载判定出栈，协调器据此把 WebView 换回下层
  useEffect(() => {
    cancelCloseH5Layer(hostId);
    return () => scheduleCloseH5Layer(hostId);
  }, [hostId]);

  useEffect(() => subscribeLayers(() => setAtBottom(isTopLayerAtBottom())), []);

  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => handleBackPress(getMainPage()));
    return () => sub.remove();
  }, []));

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
