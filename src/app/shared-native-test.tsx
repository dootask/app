import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getLayers, getRecentRoutes, isSimulatedSource, openH5Layer, subscribeLayers } from '../features/shared-webview/coordinator';

let projectSeq = 0;

/**
 * 单 WebView 搬运原型 · 原生页（模拟 RN 聊天页，开发用）
 *
 * 「打开」把唯一的 WebView 切到指定路由后推入新的 H5 层，可无限交替 H5 → 原生 → H5 → …
 * 真实网页下路由取网页回报过的路由，或手动输入（如 /manage/project/12）
 */
export default function SharedNativeTestPage() {
  const [layers, setLayers] = useState(() => getLayers().map((l) => ({ ...l })));
  const [lastReady, setLastReady] = useState<string>('-');
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState(() => [...getRecentRoutes()]);
  const [input, setInput] = useState('');

  useEffect(() => subscribeLayers(() => {
    setLayers(getLayers().map((l) => ({ ...l })));
    setRecent([...getRecentRoutes()]);
  }), []);

  const open = useCallback(async (route: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const { readyMs } = await openH5Layer(route);
      setLastReady(readyMs < 0 ? '超时（>800ms，可能渲染被暂停）' : `${readyMs} ms`);
    } catch (error) {
      setLastReady(String(error));
    } finally {
      setBusy(false);
    }
  }, [busy]);

  // 模拟网页没有真实路由，沿用自增的 /project/N
  const isSimulated = isSimulatedSource();

  return (
    <SafeAreaView style={styles.page} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Text style={styles.back}>‹ 返回</Text>
        </Pressable>
        <Text style={styles.title}>原生页（模拟聊天）</Text>
      </View>
      <ScrollView contentContainerStyle={styles.body}>
        {['张三：项目排期发你了', '我：收到', '张三：[项目卡片] 点下面按钮打开'].map((text) => (
          <View key={text} style={styles.bubble}>
            <Text>{text}</Text>
          </View>
        ))}
        {isSimulated ? (
          <Pressable style={[styles.button, busy && styles.disabled]} onPress={() => open(`/project/${++projectSeq}`)}>
            <Text style={styles.buttonText}>{busy ? '切换中…' : '打开项目（复用 WebView 从右侧推入）'}</Text>
          </Pressable>
        ) : (
          <>
            <View style={styles.inputRow}>
              <TextInput
                style={styles.input}
                value={input}
                onChangeText={setInput}
                placeholder="/manage/project/12"
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Pressable style={[styles.go, busy && styles.disabled]} onPress={() => input.trim() && open(input.trim())}>
                <Text style={styles.buttonText}>打开</Text>
              </Pressable>
            </View>
            <Text style={styles.meta}>网页里访问过的路由（点击打开）：</Text>
            {recent.map((route) => (
              <Pressable key={route} style={[styles.routeItem, busy && styles.disabled]} onPress={() => open(route)}>
                <Text style={styles.routeText}>{route}</Text>
              </Pressable>
            ))}
          </>
        )}
        <Text style={styles.meta}>上次切路由到 ready：{lastReady}</Text>
        <Text style={styles.meta}>H5 层记录（WebView 挂在最后一层）：</Text>
        {layers.map((layer) => (
          <Text key={layer.hostId} style={styles.layer}>
            {layer.hostId}：{layer.history.join(' → ')}
          </Text>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#eef1f5' },
  header: { height: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, backgroundColor: '#fff' },
  back: { fontSize: 17, color: '#2f7ae5', marginRight: 12 },
  title: { fontSize: 17, fontWeight: '600' },
  body: { padding: 16 },
  bubble: { alignSelf: 'flex-start', backgroundColor: '#fff', borderRadius: 10, padding: 10, marginBottom: 10 },
  button: { marginTop: 12, backgroundColor: '#2f7ae5', borderRadius: 10, padding: 14, alignItems: 'center' },
  disabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  meta: { marginTop: 14, color: '#555' },
  layer: { marginTop: 4, color: '#333' },
  inputRow: { marginTop: 12, flexDirection: 'row', gap: 8 },
  input: { flex: 1, backgroundColor: '#fff', borderRadius: 10, paddingHorizontal: 12, fontSize: 15 },
  go: { backgroundColor: '#2f7ae5', borderRadius: 10, paddingHorizontal: 18, justifyContent: 'center' },
  routeItem: { marginTop: 6, backgroundColor: '#fff', borderRadius: 8, padding: 10 },
  routeText: { color: '#2f7ae5' },
});
