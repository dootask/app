import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SharedWebViewHost as Host } from '../../modules/shared-webview';
import { SHARED_WEB_TEST_HTML } from '../devtools/sharedWebTestHtml';
import { handleBackPress } from '../bridge/navigation';
import {
  bootRootLayer,
  cancelCloseH5Layer,
  getMainPage,
  isMainLayerActive,
  isTopLayerAtBottom,
  nextHostId,
  scheduleCloseH5Layer,
  subscribeLayers,
} from '../features/shared-webview/coordinator';
import { useLocalWebReady } from '../native';

/**
 * 单 WebView 搬运原型 · H5 层（开发用）：dootask://shared-web-test（模拟网页）、dootask://shared-web-test?real=1（真实网页）
 *
 * 无 hostId 参数时为根层（模拟会话列表所在的主页面），负责首次加载；
 * 有 hostId 时为原生页推入的 H5 层，WebView 在推入前已由协调器指向此占位。
 */
export default function SharedWebTestPage() {
  const params = useLocalSearchParams<{ hostId?: string; real?: string }>();
  const [hostId] = useState(() => params.hostId ?? nextHostId());
  const isRoot = !params.hostId;
  // 主页面已切到共享 WebView 时不能再起测试根层（会顶掉主页面），改从主页面直接打开原生测试页
  const [mainActive] = useState(() => isRoot && isMainLayerActive());
  const real = params.real === '1';
  // 真实网页与主页面同源（开发地址或本地 Web 服务），共享登录态
  const { url: webUrl } = useLocalWebReady();

  useEffect(() => {
    if (!isRoot || !Host || mainActive) return;
    if (!real) void bootRootLayer(hostId, { html: SHARED_WEB_TEST_HTML });
    else if (webUrl) void bootRootLayer(hostId, { url: webUrl });
  }, [hostId, isRoot, mainActive, real, webUrl]);

  // 以卸载判定出栈：transitionEnd 的 closing 在被新页面覆盖时也会触发，不能用来判断关闭。
  // 侧滑返回在动画结束后卸载；按钮返回在动画开始时卸载，滑出过程由 react-native-screens 的截图承担
  useEffect(() => {
    cancelCloseH5Layer(hostId);
    return () => scheduleCloseH5Layer(hostId);
  }, [hostId]);

  // 返回先交网页层内处理（关弹窗、层内后退），到底时网页回 exitLayer 由协调器弹出本页；
  // 网页没接管返回键时（未加载完等）返回 false，走默认出栈
  useFocusEffect(useCallback(() => {
    if (isRoot) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => handleBackPress(getMainPage()));
    return () => sub.remove();
  }, [isRoot]));

  // iOS 侧滑：层内还能后退时交给网页自己的边缘滑动返回，到底才启用原生侧滑退出本层
  const [atBottom, setAtBottom] = useState(isTopLayerAtBottom);
  useEffect(() => subscribeLayers(() => setAtBottom(isTopLayerAtBottom())), []);

  return (
    <SafeAreaView style={styles.page} edges={['top', 'bottom']}>
      <Stack.Screen options={{ gestureEnabled: isRoot || atBottom }} />
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Text style={styles.back}>‹ 返回</Text>
        </Pressable>
        <Text style={styles.title}>H5 层 {hostId}{isRoot ? '（根）' : ''}</Text>
        <Pressable onPress={() => router.push('/shared-native-test')} hitSlop={12} style={styles.native}>
          <Text style={styles.back}>原生页 ›</Text>
        </Pressable>
      </View>
      {mainActive ? (
        <Text style={styles.missing}>主页面已使用共享 WebView，请在主页面打开 dootask-dev://shared-native-test 测试。</Text>
      ) : Host ? (
        <Host hostId={hostId} style={styles.host} />
      ) : (
        <Text style={styles.missing}>当前安装包不含 DooTaskSharedWebView 原生模块，请重新构建。</Text>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#fff' },
  header: { height: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#ddd' },
  back: { fontSize: 17, color: '#2f7ae5', marginRight: 12 },
  title: { fontSize: 17, fontWeight: '600' },
  native: { marginLeft: 'auto' },
  host: { flex: 1, backgroundColor: '#f2f2f2' },
  missing: { padding: 20, color: '#c00' },
});
