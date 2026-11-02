import { onShellEvent, shellRequest } from '../../shared-webview/shellRpc';

/**
 * AI 会话与任务的网页接口（网页端见 utils/sharedWebViewDialogAi.js、sharedWebViewTask.js，协议见 docs/chat-rewrite/bridge.md）
 * 失败时 reject 网页给的原因，由调用方提示
 */

export interface AiSessionItem {
  id: number;
  title: string;
  current: boolean;
  /** 毫秒时间戳 */
  createdAt: number;
}

export interface ComposeModels {
  groups: { label: string; options: { id: string; label: string }[] }[];
  /** 上次用的（或默认的）模型 id */
  current: string;
}

export interface ComposeEvent {
  session: string;
  id: string;
  text: string;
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
    setModel: (model: string) => shellRequest('ai.setModel', { session, model }),
    /** 新会话、切换历史会话：完成后网页已换成新会话的消息 */
    sessionCreate: () => shellRequest('ai.sessionCreate', { session }),
    sessionList: (page: number) => shellRequest<{ list: AiSessionItem[]; hasMore: boolean }>('ai.sessionList', { session, page }),
    sessionOpen: (id: number) => shellRequest('ai.sessionOpen', { session, id }),
    sessionRename: (id: number, title: string) => shellRequest<{ title: string }>('ai.sessionRename', { session, id, title }),
    composeModels: () => shellRequest<ComposeModels>('ai.composeModels', { session }),
    /** 开始生成，返回生成 id，内容经 onCompose 推送 */
    compose: (params: { prompt: string; model: string; draft: string; replyId?: number }) => shellRequest<string>('ai.compose', { session, ...params }),
    composeCancel: (id: string) => shellRequest('ai.composeCancel', { session, id }),
    onCompose: (listener: (event: ComposeEvent) => void) => onShellEvent<ComposeEvent>('ai.compose', (event) => {
      if (event.session === session) listener(event);
    }),
  };
}

export type DialogAi = ReturnType<typeof dialogAi>;

export interface FlowItem {
  id: number;
  name: string;
  color: string;
  status: string;
}

export const taskApi = {
  open: (id: number) => shellRequest('task.open', { id }),
  /** 有工作流时为可流转的状态（current 为当前状态，0 为没有），否则为是否已完成 */
  statusMenu: (id: number) => shellRequest<{ flow: FlowItem[]; current: number } | { complete: boolean }>('task.statusMenu', { id }),
  /** choose：有多个结束（或开始）状态，选一个后带上 flowItemId 与 complete 再调用 */
  setStatus: (id: number, params: { flowItemId?: number; complete?: boolean }) => shellRequest<{ msg: string } | { choose: FlowItem[] }>(
    'task.setStatus', { id, ...params },
  ),
};
