import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { GENERATE_TEXTS } from '../features/ai/AiGenerateSheet';
import { WebGenerateSheet, webGenerateApi, type WebGenerateConfig } from '../features/ai/WebGenerateSheet';
import { useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';

/**
 * 网页的生成类 AI 弹窗（新建项目、汇报整理、汇报分析、微应用），由 ai.assistant 经 shellOpenNative('aiGenerate', {session}) 打开
 * 透明页上只有生成弹窗，下面仍是网页；配置取到后再弹出，取不到直接退回
 */
export default function AiGeneratePage() {
  const colors = useColors();
  useTranslations(GENERATE_TEXTS);
  const { session = '' } = useLocalSearchParams<{ session?: string }>();
  const [config, setConfig] = useState<WebGenerateConfig | null>(null);

  useEffect(() => {
    let stale = false;
    webGenerateApi.init(session).then((res) => !stale && setConfig(res), () => !stale && router.back());
    return () => {
      stale = true;
    };
  }, [session]);

  return config && <WebGenerateSheet session={session} config={config} colors={colors} onClose={() => router.back()} />;
}
