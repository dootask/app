import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { t, useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { useColors } from '../../ui/tokens';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';

const TEXTS = ['数学公式'] as const;

/**
 * 查看数学公式：原生文字排不了公式，用 WebView 显示 MathML；内容是纯展示，不开 JS
 */
export function MathScreen({ mathml, source }: { mathml: string; source: string }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const html = useMemo(() => {
    const escaped = source.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>
body{margin:0;padding:24px 16px;background:${colors.bg};color:${colors.text};font-family:serif}
.formula{overflow-x:auto;font-size:24px;padding:16px 0}
pre{margin:24px 0 0;padding:12px;border-radius:8px;background:${colors.surface};color:${colors.text3};font:13px/1.5 monospace;white-space:pre-wrap;word-break:break-all}
</style><div class="formula">${mathml}</div><pre>${escaped}</pre>`;
  }, [mathml, source, colors]);
  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader title={t('数学公式')} colors={colors} onBack={() => router.back()} />
      <WebView source={{ html }} originWhitelist={['about:*']} javaScriptEnabled={false} style={{ backgroundColor: colors.bg }} />
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 } });
