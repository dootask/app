import { useEffect, useMemo } from 'react';

import type { AiProcessBlock } from '../dialog/ai/AiBody';
import { RichBlocks } from '../dialog/message/RichText';
import type { Block } from '../dialog/message/types';
import { onShellEvent, shellRequest } from '../shared-webview/shellRpc';
import { descriptionTone } from '../task/TaskDescription';
import type { Colors } from '../../ui/tokens';
import { AiGenerateSheet, type GenerateModels, type GenerateRequest, type GenerateSource, type GenerateStarted, type GenerateStatus } from './AiGenerateSheet';

/** 弹窗配置（调用方翻译好）：标题、说明、示例、应用按钮文字（空为默认）、是否打开即生成 */
export interface WebGenerateConfig {
  title: string;
  description: string;
  examples: string[];
  applyText: string;
  autoSubmit: boolean;
}

interface UpdateEvent {
  session: string;
  id: string;
  status: GenerateStatus;
  error?: string;
  process: AiProcessBlock[];
  /** 展示内容（网页按调用方的 onRender 转好） */
  blocks: Block[];
}

/** 一轮的结果：生成 id（应用时交给网页）与展示内容 */
interface Output {
  id: string;
  blocks: Block[];
}

/**
 * 网页生成类场景的接口（网页端见 resources/web/src/shared-webview/ai-generate.ts，协议见 docs/chat-rewrite/bridge.md「AI 生成弹窗」）
 * session 为网页打开时给的标识；提示（应用失败等）都由网页给
 */
export const webGenerateApi = {
  init: (session: string) => shellRequest<WebGenerateConfig>('aiGenerate.init', { session }),
  close: (session: string) => shellRequest('aiGenerate.close', { session }),
  source: (session: string): GenerateSource<Output> => ({
    models: () => shellRequest<GenerateModels>('aiGenerate.models'),
    start: (request: GenerateRequest) => shellRequest<GenerateStarted>('aiGenerate.start', { session, ...request }),
    cancel: (id: string) => shellRequest('aiGenerate.cancel', { session, id }),
    subscribe: (listener) => onShellEvent<UpdateEvent>('aiGenerate.update', ({ session: from, id, status, error, process, blocks }) => {
      if (from === session) listener({ id, status, error, process, result: { id, blocks } });
    }),
  }),
  apply: (session: string, id: string) => shellRequest('aiGenerate.apply', { session, id }),
};

/**
 * 网页的生成类 AI 弹窗（新建项目、汇报整理、汇报分析、微应用）：配置、生成与应用都在网页，这里只渲染
 * 结果按块显示（汇报、分析是富文本）；应用时等网页 onApply 的结果，成功才关
 */
export function WebGenerateSheet({ session, config, colors, onClose }: {
  session: string; config: WebGenerateConfig; colors: Colors; onClose: () => void;
}) {
  const source = useMemo(() => webGenerateApi.source(session), [session]);
  const tone = useMemo(() => descriptionTone(colors), [colors]);

  useEffect(() => () => {
    webGenerateApi.close(session).catch(() => {});
  }, [session]);

  return (
    <AiGenerateSheet
      source={source}
      colors={colors}
      intro={{ title: config.title, description: config.description, examples: config.examples }}
      allowEmpty
      autoSubmit={config.autoSubmit}
      applyText={config.applyText}
      isEmpty={({ blocks }) => blocks.length === 0}
      renderResult={({ blocks }) => <RichBlocks blocks={blocks} tone={tone} compact />}
      onApply={({ id }) => webGenerateApi.apply(session, id)}
      onClose={onClose}
    />
  );
}
