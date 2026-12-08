import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ActivityIndicator, AppState, BackHandler, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { getLocales } from 'expo-localization';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { BridgeWebViewHandle } from '../bridge/BridgeWebView';
import { SharedBridgeWebView } from '../bridge/SharedBridgeWebView';
import { usePageActive } from '../bridge/hooks';
import { handleBackPress } from '../bridge/navigation';
import { SnapshotOverlay, usePageWebViewOverrides } from '../bridge/modules/webview/overrides';
import { hideSnapshot } from '../bridge/modules/webview/state';
import type { PageInfo } from '../bridge/protocol';
import { FIRST_PAGE_NAME } from '../config';
import { clearAllNotifications, refreshNotificationPermission } from '../features/notifications';
import { usePushClickHandler } from '../features/push';
import { ensureAppUniqueId, KeyboardInset, migrateLegacyCaches, useDeepLinkHandler, useLocalWebReady } from '../native';

/**
 * 主页面（对应 eeui pages/index.vue）：全屏 WebView 承载 DooTask 前端
 */
export default function MainPage() {
  const ref = useRef<BridgeWebViewHandle>(null);
  const webLoadedRef = useRef(false);
  const [nativeReady, setNativeReady] = useState(false);
  const { url: webUrl, failed: webFailed, retry: retryWeb } = useLocalWebReady();
  const getLoadedPage = useCallback(() => webLoadedRef.current ? ref.current?.page ?? null : null, []);
  useDeepLinkHandler(getLoadedPage);
  usePushClickHandler(getLoadedPage);

  useEffect(() => {
    let disposed = false;
    void migrateLegacyCaches().then(() => {
      ensureAppUniqueId();
      if (!disposed) setNativeReady(true);
    }).catch((error) => console.warn('[native] 初始化失败', error));
    return () => { disposed = true; };
  }, []);

  if (!nativeReady || !webUrl) {
    return (
      <View style={styles.center}>
        {webFailed ? <WebServerFailed onRetry={retryWeb} /> : <ActivityIndicator />}
      </View>
    );
  }
  return <ReadyMainPage bridgeRef={ref} webLoadedRef={webLoadedRef} webUrl={webUrl} />;
}

const failedText = {
  zh: { message: '本地服务启动失败', retry: '重试' },
  hant: { message: '本機服務啟動失敗', retry: '重試' },
  en: { message: 'Failed to start the local service', retry: 'Retry' },
};

/** 本地 Web 服务多次重试仍失败（如端口被占用）时给出提示与手动重试，避免停在加载圈 */
function WebServerFailed({ onRetry }: { onRetry(): void }) {
  const tag = getLocales()[0]?.languageTag ?? '';
  const text = /^zh[-_]?(hant|tw|hk|mo)/i.test(tag) ? failedText.hant : /^zh/i.test(tag) || !tag ? failedText.zh : failedText.en;
  return (
    <>
      <Text style={styles.failedText}>{text.message}</Text>
      <Pressable accessibilityRole="button" onPress={onRetry} style={({ pressed }) => [styles.retryButton, pressed && { opacity: 0.6 }]}>
        <Text style={styles.retryText}>{text.retry}</Text>
      </Pressable>
    </>
  );
}

// 就绪后再挂载页面生命周期，避免等待服务时提前消费首次 resume。
function ReadyMainPage({ bridgeRef: ref, webLoadedRef, webUrl }: {
  bridgeRef: RefObject<BridgeWebViewHandle | null>;
  webLoadedRef: RefObject<boolean>;
  webUrl: string;
}) {
  const { props: webViewProps, onPage, captureRef, values: webViewValues, url: overrideUrl } = usePageWebViewOverrides(FIRST_PAGE_NAME, ref);
  const resumeNum = useRef(0);
  const insets = useSafeAreaInsets();

  const info = useMemo<PageInfo>(
    () => ({ pageName: FIRST_PAGE_NAME, pageType: 'app', url: webUrl, params: {} }),
    [webUrl],
  );

  usePageActive(
    () => {
      const page = ref.current?.page;
      page?.invokeWindow('__onPageResume', resumeNum.current);
      resumeNum.current++;
      // 对齐旧 index.vue pageResume：从系统设置返回后刷新通知权限提示，并清空通知栏
      if (page) void refreshNotificationPermission(page);
      clearAllNotifications().catch((error) => console.warn('[index] 清除通知失败', error));
    },
    () => ref.current?.page?.invokeWindow('__onPagePause'),
  );

  // 前台兜底：若网页侧因 IDB 挂起或异常未能隐藏 SnapshotOverlay，4 秒后由原生侧强制撤掉，避免静态截图一直盖在首页上
  useEffect(() => {
    if (!webViewValues.snapshotVisible) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      if (AppState.currentState !== 'active') return;
      timer = setTimeout(() => {
        const page = ref.current?.page;
        if (!page || AppState.currentState !== 'active') return;
        console.warn('[index] 前台恢复后 SnapshotOverlay 超时未隐藏，强制关闭');
        hideSnapshot(page);
      }, 4000);
    };
    arm();
    const sub = AppState.addEventListener('change', arm);
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [webViewValues.snapshotVisible, ref]);

  // 只在获得焦点时接管返回键，否则被扫码/预览等原生页覆盖时仍会抢走返回事件
  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => handleBackPress(ref.current?.page));
    return () => sub.remove();
  }, [ref]));

  const onCreateTarget = useCallback((url: string) => {
    ref.current?.page?.invokeWindow('__onCreateTarget', url);
  }, [ref]);

  return (
    <KeyboardInset edgeToEdge style={{ flex: 1 }} enabled={webViewValues.keyboardAvoid}>
      <View ref={captureRef} collapsable={false} style={{ flex: 1 }}>
        <SharedBridgeWebView
          {...webViewProps}
          ref={ref}
          info={info}
          url={overrideUrl ?? webUrl}
          onPage={onPage}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          // 对齐 eeui 首页 fullscreen：iOS 底部负 inset 抵消安全区，键盘弹出时前端的底部安全区占位藏到键盘后面，
          // 否则输入框与键盘之间会多出一段安全区距离
          contentInset={Platform.OS === 'ios' ? { bottom: -insets.bottom } : undefined}
          // 对齐 eeui 首页 hiddenDone：隐藏 iOS 键盘上方的上一项/下一项/完成工具条
          hideKeyboardAccessoryView
          // iOS 允许前端 focus() 直接弹出键盘（默认需用户点击），与 Android 一致，搜索页进入时可自动聚焦
          keyboardDisplayRequiresUserAction={false}
          onCreateTarget={onCreateTarget}
          onLoadStart={(event) => {
            // Android 的 pushState（doUpdateVisitedHistory）也会触发 loadStart 且不会有 onLoad，此时 loading 为 false
            if (event.nativeEvent.loading) webLoadedRef.current = false;
            webViewProps.onLoadStart?.(event);
          }}
          onLoad={(event) => {
            webViewProps.onLoad?.(event);
            webLoadedRef.current = true;
          }}
        />
      </View>
      <SnapshotOverlay values={webViewValues} />
    </KeyboardInset>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  failedText: { fontSize: 15, color: '#8a8a8a', textAlign: 'center' },
  retryButton: { paddingHorizontal: 28, paddingVertical: 10, borderRadius: 20, backgroundColor: '#8BCF70' },
  retryText: { fontSize: 15, color: '#fff', fontWeight: '500' },
});
