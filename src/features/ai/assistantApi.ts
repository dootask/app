import type { AiBody } from '../dialog/message/types';
import type { CardRunResult } from '../dialog/ai/AiBody';
import { onShellEvent, shellRequest } from '../shared-webview/shellRpc';
import type { AiModels } from './AiComposer';
import type { AiMode } from './ModelModeSheet';

/**
 * AI 助手的网页接口（网页端见 resources/web/src/shared-webview/assistant.ts，协议见 docs/chat-rewrite/bridge.md「AI 助手」）
 * 状态都在网页：原生发起操作，内容经 assistant.update 推回；失败时 reject 网页给的原因，由调用方提示
 */

export type AssistantStatus = 'running' | 'waiting_confirm' | 'done' | 'error' | 'cancelled';

export type Feedback = 'like' | 'dislike' | '';

/** 一轮：问题与回复 */
export interface AssistantTurn {
  key: string;
  /** 最后一轮（可编辑问题、重新生成） */
  last: boolean;
  user: { id: number; text: string; images: string[] } | null;
  assistant: {
    id: number;
    status: AssistantStatus;
    body: AiBody;
    /** 复制用的纯文本 */
    text: string;
    /** 模型名 */
    model: string;
    time: string;
    feedback: Feedback;
  } | null;
}

export interface AssistantState {
  /** 当前分段（和 AI 助手私聊里的分段），新会话还没发问时为 0 */
  sessionId: number;
  /** 正在打开会话（显示骨架） */
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  /** 有回复在生成 */
  busy: boolean;
  /** 历史里还有未读的分段 */
  historyUnread: boolean;
}

/** 推送：keys 为全部轮次（从早到晚），upsert 为变了的 */
export interface AssistantUpdate extends AssistantState {
  keys: string[];
  upsert: AssistantTurn[];
}

/** 打开时所在的页面 / 对象；type 为对象类型（定图标），没有对象时为 page */
export interface AssistantContext {
  label: string;
  type: 'task' | 'dialog' | 'project' | 'file' | 'report' | 'page';
}

export interface AssistantOpened extends AssistantUpdate {
  language: string;
  context: AssistantContext | null;
  /** 欢迎页的建议（icon 为网页的图标名） */
  prompts: { text: string; icon: string }[];
}

export interface AssistantHistoryItem {
  id: number;
  title: string;
  time: string;
  /** 未读的回复数 */
  unread: number;
  current: boolean;
}

/** 打开时的目标：要打开的历史分段；从原生会话页、任务页打开时带当前会话 / 任务，从二级网页页面打开时带它的当前地址，从应用页打开时带应用入口（页面标签与欢迎页建议按它） */
export interface AssistantTarget {
  sessionId?: number;
  dialogId?: number;
  taskId?: number;
  url?: string;
  appWindow?: string;
}

/** 批量建任务逐条请求，给足时间 */
const BATCH_TIMEOUT = 120000;

/** 浮动按钮的状态：visible 该不该显示（已登录、AI 应用可见、没在 ai 插件里关掉），unread 红点（和 AI 助手的私聊有未读） */
export interface FloatState {
  visible: boolean;
  unread: boolean;
}

/** 浮动按钮的状态：取当前值、订阅变化 */
export const floatState = {
  get: () => shellRequest<FloatState>('assistant.floatVisible'),
  subscribe: (listener: (state: FloatState) => void) => onShellEvent<FloatState>('assistant.floatVisible', listener),
};

export function assistantApi(session: string) {
  return {
    open: (target: AssistantTarget) => shellRequest<AssistantOpened>('assistant.open', { session, ...target }),
    close: () => shellRequest('assistant.close', { session }),
    /** 模型就是和 AI 助手私聊的模型：切换即保存，发送时服务端按保存的模型回复 */
    models: () => shellRequest<AiModels>('assistant.models', { session }),
    selectModel: (model: string) => shellRequest('assistant.selectModel', { session, model }),
    selectMode: (mode: AiMode) => shellRequest('assistant.selectMode', { session, mode }),
    /** context：带上打开时的页面信息 */
    send: (params: { text: string; images: string[]; context: boolean }) => shellRequest('assistant.send', { session, ...params }),
    /** 重新生成最后一轮；text 有值时为改了问题 */
    regenerate: (messageId: number, text?: string) => shellRequest('assistant.regenerate', { session, messageId, text }),
    stop: () => shellRequest('assistant.stop', { session }),
    resume: (messageId: number, confirmId: string, approved: boolean) => shellRequest('assistant.resume', { session, messageId, confirmId, approved }),
    cardAction: (messageId: number, cardId: string, action: string) => shellRequest('assistant.cardAction', { session, messageId, cardId, action }),
    /** 勾选的行逐条建任务；errors 为各行失败原因 */
    batchCreate: (messageId: number, cardId: string, rows: { index: number; name: string }[]) => shellRequest<{ created: number; errors: Record<number, string> }>(
      'assistant.batchCreate', { session, messageId, cardId, rows }, BATCH_TIMEOUT,
    ),
    /** 带操作的卡片上的操作（见 AiActions.cardRun） */
    cardRun: (messageId: number, cardId: string, action: string, params?: Record<string, unknown>) => shellRequest<CardRunResult>(
      'assistant.cardRun', { session, messageId, cardId, action, ...params }, BATCH_TIMEOUT,
    ),
    feedback: (messageId: number, value: Feedback, reason?: string) => shellRequest('assistant.feedback', { session, messageId, value, reason }),
    loadMore: () => shellRequest('assistant.loadMore', { session }),
    newSession: () => shellRequest('assistant.newSession', { session }),
    history: () => shellRequest<AssistantHistoryItem[]>('assistant.history', { session }),
    load: (sessionId: number) => shellRequest('assistant.load', { session, sessionId }),
    /** 删除分段会连私聊里的消息一起删 */
    remove: (sessionId: number) => shellRequest('assistant.delete', { session, sessionId }),
    clear: () => shellRequest('assistant.delete', { session, all: true }),
    onUpdate: (listener: (update: AssistantUpdate) => void) => onShellEvent<AssistantUpdate & { session: string }>('assistant.update', (event) => {
      if (event.session === session) listener(event);
    }),
  };
}

export type AssistantApi = ReturnType<typeof assistantApi>;
