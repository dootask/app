import type { GenerateModels, GenerateStarted } from '../../ai/AiGenerateSheet';
import type { AiMode } from '../../ai/ModelModeSheet';
import type { AiProcessBlock, CardRunResult } from './AiBody';
import { onShellEvent, shellRequest } from '../../shared-webview/shellRpc';

/**
 * AI 会话的网页接口（网页端见 utils/sharedWebViewDialogAi.js，协议见 docs/chat-rewrite/bridge.md）
 * 失败时 reject 网页给的原因，由调用方提示
 */

export interface AiSessionItem {
  id: number;
  title: string;
  current: boolean;
  unread: number;
  /** 毫秒时间戳 */
  createdAt: number;
}

export interface ComposeEvent {
  session: string;
  id: string;
  text: string;
  /** 执行过程组（思考、工具调用） */
  process: AiProcessBlock[];
  status: 'running' | 'done' | 'error' | 'cancelled';
  error?: string;
}

/** 批量建任务逐条请求，给足时间 */
const BATCH_TIMEOUT = 120000;

export function dialogAi(session: string) {
  return {
    cancel: (id: number) => shellRequest('ai.cancel', { session, id }),
    resume: (id: number, confirmId: string, approved: boolean) => shellRequest('ai.resume', { session, id, confirmId, approved }),
    cardAction: (id: number, cardId: string, action: string) => shellRequest('ai.cardAction', { session, id, cardId, action }),
    /** 勾选的行逐条建任务；errors 为各行失败原因 */
    batchCreate: (id: number, cardId: string, rows: { index: number; name: string }[]) => shellRequest<{ created: number; errors: Record<number, string> }>(
      'ai.batchCreate', { session, id, cardId, rows }, BATCH_TIMEOUT,
    ),
    /** 带操作的卡片上的操作（见 AiActions.cardRun） */
    cardRun: (id: number, cardId: string, action: string, params?: Record<string, unknown>) => shellRequest<CardRunResult>(
      'ai.cardRun', { session, id, cardId, action, ...params }, BATCH_TIMEOUT,
    ),
    proactiveToggle: (key: string, enabled: boolean) => shellRequest('ai.proactiveToggle', { session, key, enabled }),
    /** 最后一轮重新生成（id 为回复）或改问题再问（id 为提问，带 text） */
    regenerate: (id: number, text?: string) => shellRequest('ai.regenerate', { session, id, ...(text === undefined ? {} : { text }) }),
    setModel: (model: string) => shellRequest('ai.setModel', { session, model }),
    setMode: (mode: AiMode) => shellRequest('ai.setMode', { session, mode }),
    /** 新会话、切换历史会话：完成后网页已换成新会话的消息 */
    sessionCreate: () => shellRequest('ai.sessionCreate', { session }),
    sessionList: (page: number) => shellRequest<{ list: AiSessionItem[]; hasMore: boolean }>('ai.sessionList', { session, page }),
    sessionOpen: (id: number) => shellRequest('ai.sessionOpen', { session, id }),
    sessionRename: (id: number, title: string) => shellRequest<{ title: string }>('ai.sessionRename', { session, id, title }),
    composeModels: () => shellRequest<GenerateModels>('ai.composeModels', { session }),
    /** 开始生成（可接着追问 conversationId、重新生成 regenerateId），内容经 onCompose 推送 */
    compose: (params: { prompt: string; model: string; draft: string; replyId?: number; conversationId?: number; regenerateId?: number }) =>
      shellRequest<GenerateStarted>('ai.compose', { session, ...params }),
    composeCancel: (id: string) => shellRequest('ai.composeCancel', { session, id }),
    onCompose: (listener: (event: ComposeEvent) => void) => onShellEvent<ComposeEvent>('ai.compose', (event) => {
      if (event.session === session) listener(event);
    }),
  };
}

export type DialogAi = ReturnType<typeof dialogAi>;
