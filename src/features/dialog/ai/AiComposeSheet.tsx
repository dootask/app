import { useMemo } from 'react';
import { Text } from 'react-native';

import { AiGenerateSheet, GENERATE_TEXTS, type GenerateSource } from '../../ai/AiGenerateSheet';
import { t } from '../../../ui/i18n';
import { typography, type Colors } from '../../../ui/tokens';
import type { DialogAi } from './api';

export const COMPOSE_TEXTS = [...GENERATE_TEXTS, '请简要描述消息的主题、语气或要点，AI 将生成完整消息'] as const;

/**
 * 输入区 AI 生成：写需求、选模型，流式看到生成的消息，可接着追问，「应用此内容」替换输入栏的内容
 * 参考会话信息、最近消息、正在回复的消息与输入栏草稿（由网页组装）
 */
export function AiComposeSheet({ api, colors, getDraft, replyId, onApply, onClose }: {
  api: DialogAi; colors: Colors; getDraft: () => string; replyId?: number; onApply: (text: string) => void;
  onClose: () => void;
}) {
  const source = useMemo<GenerateSource<string>>(() => ({
    models: api.composeModels,
    start: (request) => api.compose({ ...request, draft: getDraft(), replyId }),
    cancel: api.composeCancel,
    subscribe: (listener) => api.onCompose(({ id, status, error, process, text }) => listener({ id, status, error, process, result: text })),
    // getDraft 每次生成时现取，不必跟着换
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [api, replyId]);

  return (
    <AiGenerateSheet
      source={source}
      colors={colors}
      placeholder={t('请简要描述消息的主题、语气或要点，AI 将生成完整消息')}
      isEmpty={(text) => !text.trim()}
      renderResult={(text) => <Text style={[typography.body, { color: colors.text }]} selectable>{text}</Text>}
      onApply={(text) => onApply(text.trim())}
      onClose={onClose}
    />
  );
}
