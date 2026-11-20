import { onShellEvent, shellRequest } from '../shared-webview/shellRpc';
import type { AiProcessBlock } from '../dialog/ai/AiBody';
import type { GenerateModels, GenerateRequest, GenerateStarted, GenerateStatus } from '../ai/AiGenerateSheet';

/**
 * 新建项目弹窗向网页取数与提交（网页端 resources/web/src/shared-webview/project-add.ts，协议见 docs/chat-rewrite/bridge.md「新建项目」）
 */

/** 任务列表模板：一组预设的列表名 */
export interface ColumnTemplate {
  name: string;
  columns: string[];
}

export interface ProjectDraft {
  name: string;
  columns: string[];
}

export interface ProjectAiEvent extends ProjectDraft {
  id: string;
  status: GenerateStatus;
  error?: string;
  /** 执行过程组（思考、工具调用） */
  process: AiProcessBlock[];
}

export const projectAddApi = {
  /** 模板（不含空白模板）与 AI 是否可用 */
  init: () => shellRequest<{ templates: ColumnTemplate[]; ai: boolean }>('projectAdd.init'),
  /** 建好后网页已存进项目列表；msg 为成功提示 */
  submit: (draft: ProjectDraft & { flow: boolean }) => shellRequest<{ projectId: number; msg: string }>('projectAdd.submit', { ...draft }),
  /** 网页打开项目页（弹窗收起后） */
  open: (projectId: number) => shellRequest('projectAdd.open', { projectId }),
  aiModels: () => shellRequest<GenerateModels>('projectAdd.aiModels'),
  /** 按要求（可空）与已填的名称、列表生成，可接着追问、重新生成；内容经 onAi 推送 */
  ai: (params: GenerateRequest & ProjectDraft) => shellRequest<GenerateStarted>('projectAdd.ai', { ...params }),
  aiCancel: (id: string) => shellRequest('projectAdd.aiCancel', { id }),
  onAi: (listener: (event: ProjectAiEvent) => void) => onShellEvent<ProjectAiEvent>('projectAdd.ai', listener),
};
