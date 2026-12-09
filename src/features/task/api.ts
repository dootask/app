import { onShellEvent, shellRequest } from '../shared-webview/shellRpc';
import type { AiProcessBlock } from '../dialog/ai/AiBody';
import type { GenerateModels, GenerateStarted, GenerateStatus } from '../ai/AiGenerateSheet';
import type { Colors } from '../../ui/tokens';
import type { AiBody, Block, MsgBody, WebMember, WebUser } from '../dialog/message/types';
import type { UploadTarget } from '../dialog/upload';

/**
 * 任务的网页接口（网页端见 utils/sharedWebViewTask*.js，协议见 docs/chat-rewrite/bridge.md「任务」）
 * 失败时 reject 网页给的原因，由调用方提示；成功的提示文字（msg）由调用方显示
 */

export interface FlowItem {
  id: number;
  name: string;
  color: string;
  status: string;
}

/** 工作流状态的颜色（同网页 flowTone）：自定义颜色（#RRGGBB）优先，否则按状态取；状态也不认识时为次要文字色 */
export function flowColor(color: string, status: string, colors: Colors): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  switch (status) {
    case 'start': return colors.statusStart;
    case 'progress': return colors.statusProgress;
    case 'test': return colors.statusTest;
    case 'end': return colors.statusEnd;
    default: return colors.text2;
  }
}

export interface Msg {
  msg: string;
}

/** 改计划时间要先让用户确认（同步修改主任务 / 子任务、清除时间），确认后带 confirmed 再调一次 */
export interface TimesConfirm {
  confirm: { title: string; content: string };
}

export interface TimesParams {
  /** 毫秒时间戳，都为 0 是清除 */
  start: number;
  end: number;
  confirmed?: boolean;
}

export interface ContentVersion {
  id: number;
  createdAt: number;
  desc: string;
  userid: number;
}

export interface TaskTag {
  name: string;
  desc: string;
  color: string;
}

export interface Priority {
  level: number;
  name: string;
  color: string;
  /** 新建任务时选它自动设的计划天数，0 为不限时 */
  days: number;
  /** 新建任务的默认优先级 */
  isDefault: boolean;
}

/** 某个负责人在这段时间里已有的任务，按项目分组 */
export interface Conflict {
  userid: number;
  projects: { name: string; tasks: { id: number; name: string; startAt: number; endAt: number }[] }[];
}

/** 移动、复制的目标项目 / 列表 */
export interface Place {
  id: number;
  name: string;
}

export type CustomFieldType = 'text' | 'textarea' | 'number' | 'select' | 'multi_select' | 'date' | 'user' | 'checkbox' | 'url';

export interface CustomFieldOption {
  id: string;
  label: string;
  color?: string;
}

export interface CustomFieldConfig {
  icon?: string;
  max_length?: number;
  placeholder?: string;
  precision?: number;
  unit?: string;
  unit_position?: 'prefix' | 'suffix';
  min?: number | null;
  max?: number | null;
  options?: CustomFieldOption[];
  include_time?: boolean;
  multiple?: boolean;
  scope?: 'project' | 'all';
}

export interface CustomField {
  id: number;
  scope: 'global' | 'project';
  name: string;
  type: CustomFieldType;
  description: string;
  config: CustomFieldConfig;
  defaultValue: unknown;
  required: boolean;
  value: unknown;
}

export interface MoveFieldPreview {
  kept: {
    fieldId: number;
    name: string;
    display: string;
    filteredUserIds: number[];
    needsRefill: boolean;
    field: CustomField;
  }[];
  dropped: {
    fieldId: number;
    name: string;
    display: string;
  }[];
  added: {
    fieldId: number;
    hasDefault: boolean;
    required: boolean;
    needsInput: boolean;
    field: CustomField;
  }[];
  users: WebUser[];
}

export interface MoveParams {
  copy: boolean;
  projectId: number;
  columnId: number;
  /** 目标项目有工作流时必填 */
  flowItemId: number;
  /** 没有工作流时改为完成 / 未完成，不传为不变 */
  complete?: boolean;
  owners: number[];
  assists: number[];
  /** 跨项目移动 / 复制补充或覆盖的自定义字段值 */
  customFields?: Record<string, unknown>;
}

/** 动态里的变化：值、标签、成员（ids 为用户 id，names 为没有 id 的名字） */
export type LogChange =
  | { type: 'value'; text: string }
  | { type: 'tags'; tags: { name: string; color: string }[] }
  | { type: 'users'; ids: number[]; names: string[] };

/** 一条动态 */
/** 讨论里的一条消息 */
export interface TaskMessage {
  id: number;
  userid: number;
  at: number;
  body: Exclude<MsgBody, AiBody>;
}

export interface TaskLog {
  id: number;
  /** 0 为系统 */
  userid: number;
  at: number;
  detail: string;
  changes: LogChange[];
  /** 修改描述时的历史版本，0 为没有 */
  historyId: number;
  /** 关联的子任务 */
  subtask: { id: number; name: string } | null;
  /** 可重置回的工作流状态名，空为不可重置 */
  resetTo: string;
}

/** 一条流转记录 */
export interface TaskHandoff {
  id: number;
  userid: number;
  at: number;
  /** 来源（创建、指派、状态流转……） */
  label: string;
  /** 负责人变化，before 为 null 即新建时的负责人 */
  owners: { before: number[] | null; after: number[] } | null;
  /** 状态变化 [前, 后] */
  flow: [string, string] | null;
  /** 完成、归档的变化 */
  states: string[];
  note: string;
}

export interface Page<T> {
  list: T[];
  users: WebUser[];
  hasMore: boolean;
}

/** 指派负责人的选项 */
export interface HandoffOptions {
  owners: number[];
  /** 管理范围外，不可移除 */
  protected: number[];
  /** 可选的成员（含当前负责人） */
  members: WebMember[];
  noteRequired: boolean;
  /** 并发校验值，指派时带回 */
  version: string;
}

/** 任务模板：选了填入名称（title）、描述（content）与预设自定义字段（customFields） */
export interface TaskTemplate {
  id: number;
  name: string;
  title: string;
  content: string;
  projectId: number;
  projectName: string;
  customFields?: Record<string, unknown> | null;
}

/** 新建任务的项目与列表 */
export interface AddPlace {
  projectId: number;
  projectName: string;
  columnId: number;
  columnName: string;
}

/** 选择器里的项目：带上它的全部列表 */
export interface PickProject extends Place {
  columns: Place[];
}

export interface AddSubtask {
  name: string;
  /** 0 为不设负责人 */
  owner: number;
  start: number;
  end: number;
}

export interface AddParams {
  projectId: number;
  columnId: number;
  name: string;
  content: string;
  owners: number[];
  assists: number[];
  start: number;
  end: number;
  /** 优先级 level，0 为不设 */
  priority: number;
  /** 1 项目人员 / 2 任务人员 / 3 指定成员 */
  visibility: number;
  visibilityUsers: number[];
  subtasks: AddSubtask[];
  templateId: number;
  customFields?: Record<string, unknown>;
}

export interface AiParams {
  prompt: string;
  model: string;
  name: string;
  /** 描述 HTML */
  content: string;
  templateId: number;
  hasOwner: boolean;
  hasTimes: boolean;
  priorityName: string;
  projectName: string;
  columnName: string;
  subtasks: string[];
  /** 接着哪个会话追问 */
  conversationId?: number;
  /** 重新生成哪条回复（prompt 给那一轮的要求） */
  regenerateId?: number;
}

/** AI 生成的结果：描述为块结构（预览用），结束（完成或停止）时另带 HTML（填进描述） */
export interface AiOutput {
  title: string;
  blocks: Block[];
  subtasks: string[];
  content?: string;
}

export interface AiEvent extends AiOutput {
  id: string;
  status: GenerateStatus;
  /** 执行过程组（思考、工具调用） */
  process: AiProcessBlock[];
  error?: string;
}

/** 新建任务（网页端见 utils/sharedWebViewTaskAdd.js） */
export const taskAddApi = {
  /** 默认的项目与列表（优先用给定的；没有项目时为 null），自己的用户信息、时间设置，ai 为能否用 AI 生成 */
  init: (place: { projectId?: number; columnId?: number }) =>
    shellRequest<{ place: AddPlace | null; userId: number; users: WebUser[]; defaultTime: [string, string]; language: string; ai: boolean }>('taskAdd.init', place),
  /** 名称下一排的模板；more 为还有没列出的，defaultId 为本项目的默认模板（0 为没有） */
  templates: (projectId: number) => shellRequest<{ list: TaskTemplate[]; more: boolean; defaultId: number }>('taskAdd.templates', { projectId }),
  /** 项目当前启用的自定义字段（含解析后的初始默认值与默认成员） */
  fields: (projectId: number) => shellRequest<{ list: CustomField[]; users: WebUser[] }>('taskAdd.fields', { projectId }),
  searchTemplates: (projectId: number, keyword: string, page: number) =>
    shellRequest<{ list: TaskTemplate[]; hasMore: boolean }>('taskAdd.searchTemplates', { projectId, keyword, page }),
  members: (projectId: number) => shellRequest<WebMember[]>('task.members', { projectId }),
  /** 选择器：全部项目（含列表）与最近用过的项目与列表（新的在前） */
  places: () => shellRequest<{ projects: PickProject[]; recent: { projectId: number; columnId: number }[] }>('taskAdd.places'),
  /** 负责人在这段时间里已有的任务，list 为空即没有冲突 */
  conflicts: (owners: number[], start: number, end: number) =>
    shellRequest<{ list: Conflict[]; users: WebUser[] }>('taskAdd.conflicts', { owners, start, end }),
  submit: (params: AddParams) => shellRequest<Msg & { id: number }>('taskAdd.submit', { ...params }),
  /** 描述 HTML 转成块结构（预览用） */
  preview: (html: string) => shellRequest<Block[]>('dialog.richPreview', { html }),
  aiModels: () => shellRequest<GenerateModels>('taskAdd.aiModels'),
  /** 按要求（可空）与已填的内容生成标题、描述与子任务，可接着追问、重新生成；内容经 onAi 推送 */
  ai: (params: AiParams) => shellRequest<GenerateStarted>('taskAdd.ai', { ...params }),
  aiCancel: (id: string) => shellRequest('taskAdd.aiCancel', { id }),
  onAi: (listener: (event: AiEvent) => void) => onShellEvent<AiEvent>('taskAdd.ai', listener),
};

export const taskApi = {
  open: (id: number) => shellRequest('task.open', { id }),
  /** 有工作流时为可流转的状态（current 为当前状态，0 为没有），否则为是否已完成 */
  statusMenu: (id: number) => shellRequest<{ flow: FlowItem[]; current: number } | { complete: boolean }>('task.statusMenu', { id }),
  /** choose：有多个结束（或开始）状态，选一个后带上 flowItemId 与 complete 再调用 */
  setStatus: (id: number, params: { flowItemId?: number; complete?: boolean }) => shellRequest<Msg | { choose: FlowItem[] }>(
    'task.setStatus', { id, ...params },
  ),
  update: (id: number, fields: { name?: string; color?: string }) => shellRequest<Msg>('task.update', { id, ...fields }),
  /** desc：修改备注 */
  setTimes: (id: number, params: TimesParams & { desc?: string }) => shellRequest<Msg | TimesConfirm>('task.setTimes', { id, ...params }),
  /** 领取：自己成为负责人并设好计划时间 */
  receive: (id: number, params: TimesParams) => shellRequest<Msg | TimesConfirm>('task.receive', { id, ...params }),
  archive: (id: number, restore: boolean) => shellRequest<Msg>('task.archive', { id, restore }),
  remove: (id: number) => shellRequest<Msg>('task.remove', { id }),
  /** 子任务升为主任务 */
  upgrade: (id: number) => shellRequest<Msg>('task.upgrade', { id }),
  favorited: (id: number) => shellRequest<boolean>('task.favorited', { id }),
  favorite: (id: number) => shellRequest<{ favorited: boolean; msg: string }>('task.favorite', { id }),
  /** 描述编辑页：页面 HTML、要编辑的原文、TinyMCE 插件与皮肤的地址 */
  editorPage: (id: number) => shellRequest<{ page: string; html: string; base: string }>('task.editorPage', { id }),
  saveContent: (id: number, content: string) => shellRequest<Msg>('task.saveContent', { id, content }),
  /** 勾选描述里的待办：index 为块结构里该项的序号 */
  check: (id: number, index: number, checked: boolean) => shellRequest<Msg>('task.check', { id, index, checked }),
  /** 描述历史版本，新的在前；第一页第一条为当前版本 */
  contentHistory: (id: number, page: number) =>
    shellRequest<{ list: ContentVersion[]; users: WebUser[]; hasMore: boolean }>('task.contentHistory', { id, page }),
  contentVersion: (id: number, historyId: number) => shellRequest<Block[]>('task.contentVersion', { id, historyId }),
  /** 项目的标签 */
  tags: (id: number) => shellRequest<TaskTag[]>('task.tags', { id }),
  /** 新建项目标签 */
  saveTag: (id: number, tag: TaskTag) => shellRequest<{ tag: TaskTag; msg: string }>('task.saveTag', { id, ...tag }),
  /** 示例标签（按网页当前语言） */
  exampleTags: () => shellRequest<TaskTag[]>('task.exampleTags'),
  setTags: (id: number, tags: { name: string; color: string }[]) => shellRequest<Msg>('task.setTags', { id, tags }),
  priorities: () => shellRequest<Priority[]>('task.priorities'),
  setPriority: (id: number, level: number) => shellRequest<Msg>('task.setPriority', { id, level }),
  /** 项目成员，projectId 不传为任务所在项目（移动、复制时取目标项目） */
  members: (id: number, projectId?: number) => shellRequest<WebMember[]>('task.members', { id, projectId }),
  /** 全部成员（成员型自定义字段 scope='all' 用） */
  allMembers: () => shellRequest<WebMember[]>('task.allMembers'),
  setCustomFields: (id: number, values: Record<string | number, unknown>) => shellRequest<Msg>('task.setCustomFields', { id, values }),
  setOwners: (id: number, owners: number[]) => shellRequest<Msg>('task.setOwners', { id, owners }),
  setAssists: (id: number, assists: number[]) => shellRequest<Msg>('task.setAssists', { id, assists }),
  /** 交给 AI 员工（employee 为 task.employee.options 里的 userid），结果随 task.update 推送 */
  assignEmployee: (id: number, employee: number) => shellRequest<Msg>('task.assignEmployee', { id, employee }),
  /** 审阅交给员工的任务：通过、再改改（feedback 必填）、重试（没做成时） */
  reviewEmployee: (id: number, action: 'approve' | 'revise' | 'retry', feedback = '') =>
    shellRequest<Msg>('task.reviewEmployee', { id, action, feedback }),
  /** 收回交给员工的任务 */
  recallEmployee: (id: number) => shellRequest<Msg>('task.recallEmployee', { id }),
  /** 1 项目人员 / 2 任务人员 / 3 指定成员（users 不能为空） */
  setVisibility: (id: number, visibility: number, users: number[] = []) => shellRequest<Msg>('task.setVisibility', { id, visibility, users }),
  /** never / day / weekdays / week / twoweeks / month / year，或每几天 */
  setLoop: (id: number, loop: string | number) => shellRequest<Msg>('task.setLoop', { id, loop }),
  /** 负责人在这段时间里已有的其他任务，list 为空即没有冲突 */
  conflicts: (id: number, start: number, end: number) =>
    shellRequest<{ list: Conflict[]; users: WebUser[] }>('task.conflicts', { id, start, end }),
  /** 附件的下载地址（带身份） */
  fileUrl: (fileId: number) => shellRequest<{ url: string; name: string }>('task.fileUrl', { id: fileId }),
  /** 用网页的文件预览页打开附件 */
  openFile: (fileId: number) => shellRequest<boolean>('task.openFile', { id: fileId }),
  deleteFile: (fileId: number) => shellRequest<boolean>('task.deleteFile', { id: fileId }),
  /** 任务对话的 id（进入讨论用）；还没有对话时网页先创建 */
  dialog: (id: number) => shellRequest<{ dialogId: number }>('task.dialog', { id }),
  /** 上传附件的请求（发到任务对话，同 msg.uploadTarget）；任务还没有对话时网页先创建 */
  uploadTarget: (id: number) => shellRequest<UploadTarget>('task.uploadTarget', { id }),
  /** 上传成功：接口返回的消息交给网页存入缓存并刷新附件 */
  fileSent: (data: unknown) => shellRequest<boolean>('task.fileSent', { data }),
  addSub: (id: number, name: string) => shellRequest<{ id: number }>('task.addSub', { id, name }),
  /** 解除关联任务 */
  removeRelated: (id: number, relatedId: number) => shellRequest<boolean>('task.removeRelated', { id, relatedId }),
  /** 发送任务到会话，targets 为 "u:用户id" / "d:会话id"；aiNew、aiUserids 为发给 AI 前开启新会话 */
  send: (id: number, options: { targets: string[]; message: string; aiNew?: boolean; aiUserids: number[] }) => shellRequest<Msg>('task.send', { id, ...options }),
  /** 目标项目的工作流状态，没有工作流时为空 */
  moveFlow: (id: number, projectId: number) => shellRequest<FlowItem[]>('task.moveFlow', { id, projectId }),
  /** 跨项目移动 / 复制的自定义字段预检 */
  movePreview: (id: number, projectId: number) => shellRequest<MoveFieldPreview>('task.movePreview', { id, projectId }),
  move: (id: number, params: MoveParams) => shellRequest<Msg>('task.move', { id, ...params }),
  /** 任务对话里最新的几条消息（不含系统消息，按时间先后），还没有对话时为空 */
  discussion: (id: number) => shellRequest<Omit<Page<TaskMessage>, 'hasMore'>>('task.discussion', { id }),
  /** 动态（新的在前），page 从 1 开始 */
  logs: (id: number, page: number) => shellRequest<Page<TaskLog>>('task.logs', { id, page }),
  resetFromLog: (logId: number) => shellRequest<Msg>('task.resetFromLog', { logId }),
  /** 流转记录（新的在前），beforeId 为已加载的最后一条 */
  handoffs: (id: number, beforeId: number) => shellRequest<Page<TaskHandoff> & { canAssign: boolean }>('task.handoffs', { id, beforeId }),
  handoffOptions: (id: number) => shellRequest<HandoffOptions>('task.handoffOptions', { id }),
  /** owners 为完整的目标负责人（含不可移除的） */
  assign: (id: number, params: { owners: number[]; version: string; note: string }) => shellRequest<Msg>('task.assign', { id, ...params }),
};
