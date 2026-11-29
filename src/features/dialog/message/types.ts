/**
 * 网页推送的消息结构，见 docs/chat-rewrite/bridge.md「数据结构」「消息体」
 */

import type { AiMode } from '../../ai/ModelModeSheet';

export interface Run {
  text: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  code?: boolean;
  href?: string;
  mention?: 'user' | 'me' | 'task';
  /** 点了打开的微应用（配置原样交回网页） */
  app?: Record<string, unknown>;
  /** 点了填进输入栏的命令：替换或插入 */
  fill?: 'set' | 'insert';
  /** 查找高亮，只在阅读页出现 */
  hl?: 'match' | 'current';
  id?: number;
}

export interface ImageBlock {
  t: 'img';
  src: string;
  width: number;
  height: number;
  /** 原图，表情没有 */
  url?: string;
  emoticon?: boolean;
  alt?: string;
}

export interface ListItem {
  mark: 'ordered' | 'bullet' | 'checked' | 'unchecked';
  num?: number;
  /** 待办在正文里的序号，勾选时用 */
  index?: number;
  indent?: number;
  blocks: Block[];
}

export type Block =
  | { t: 'p'; runs: Run[] }
  | { t: 'h'; level: number; runs: Run[] }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'reasoning'; blocks: Block[] }
  | { t: 'list'; items: ListItem[] }
  /** runs：查找时带高亮的代码，平时没有 */
  | { t: 'code'; lang: string; text: string; runs?: Run[] }
  /** 块级数学公式：text 是源码，mathml 用于查看 */
  | { t: 'math'; text: string; mathml: string }
  | { t: 'table'; head: boolean; rows: Run[][][] }
  | ImageBlock
  | { t: 'hr' };

export interface SystemPart {
  userid?: number;
  text?: string;
}

/** 接龙名单的一条；case 是发起人写的示例 */
export interface WordChainEntry {
  id: number;
  type: 'case' | 'text';
  userid: number;
  text: string;
}

export type MsgBody =
  | { kind: 'rich'; blocks: Block[]; long?: boolean; sticker?: boolean }
  | { kind: 'typing' }
  | { kind: 'expired' }
  | AiBody
  | { kind: 'image' | 'video'; src: string; width: number; height: number; url: string }
  | { kind: 'file'; name: string; ext: string; size: number }
  | { kind: 'record'; url: string; duration: number; text: string }
  | { kind: 'location'; title: string; address: string; lng: number; lat: number }
  | { kind: 'meeting'; name: string; ended: boolean; creatorId: number; meetingId: string }
  | { kind: 'vote'; blocks: Block[]; multiple: boolean; anonymous: boolean; options: { id: string | number; text: string; voters: number[]; count: number; percent: number }[]; voted: boolean; active: boolean; own: boolean }
  | { kind: 'wordChain'; blocks: Block[]; creatorId: number; example: string; entries: string[] }
  | { kind: 'mergeForward'; title: string; lines: { userid: number; text: string }[]; count: number }
  | { kind: 'template'; blocks: Block[] }
  | { kind: 'system'; parts: SystemPart[] }
  | { kind: 'unknown' };

/** AI 回复（见 bridge.md「AI 回复」）：块时间线 + 运行状态 */
export interface AiBody {
  kind: 'ai';
  status: 'running' | 'waiting_confirm' | 'done' | 'error' | 'cancelled';
  /** 当前用户是发起人：能停止、确认、操作卡片 */
  mine: boolean;
  error?: string;
  blocks: AiBlock[];
  /** 主动消息来自哪一项（结束后才有）：project 为项目群里项目职责发的（不能在这里关），answer 为有问必答；key 为关掉这类时用的 */
  proactive?: { source: string; key: string; project: boolean; answer: boolean };
  /** 今天还能找 TA 几次（有上限且快用完时才有） */
  quota?: string;
}

export type AiRowState = 'running' | 'done' | 'error' | 'confirming' | 'skipped';

/** 执行过程里的一行：思考或工具调用 */
export interface AiRow {
  key: string;
  kind: 'reasoning' | 'tool';
  state: AiRowState;
  /** 工具名 */
  name: string;
  summary: string;
  /** 思考全文，或工具参数 */
  detail?: string;
  /** 工具结果 */
  result?: string;
}

export interface AiConfirm {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  summary: string;
  targets: string[];
}

export interface AiTaskRow {
  /** 0 为还没建成的任务（只有名字） */
  id: number;
  name: string;
  note: string;
  /** 本地有缓存时的实时信息 */
  task?: {
    name: string;
    complete: boolean;
    flowName: string;
    flowStatus: string;
    flowColor: string;
    owners: number[];
    end: string;
    overdue: boolean;
    today: boolean;
  };
  /** 取不到（已删除或无权限） */
  missing?: boolean;
}

interface AiCardBase {
  t: 'card';
  key: string;
  /** 卡片动作用 */
  id: string;
  title: string;
}

export type AiCard =
  | (AiCardBase & { card: 'tasks'; rows: AiTaskRow[] })
  | (AiCardBase & {
    card: 'batch';
    project: string;
    column: string;
    items: { name: string; end: string }[];
    /** '' 待处理 / created 已创建 / dismissed 已取消 */
    status: '' | 'created' | 'dismissed';
    created: { taskId: number; name: string }[];
    canAct: boolean;
  })
  | (AiCardBase & AiActionCard)
  | (AiCardBase & { card: 'fallback'; blocks: Block[] });

/** 跟进卡、风险卡共有的任务信息；remind 为「提醒」的默认文字 */
interface AiCardTask {
  taskId: number;
  name: string;
  end: string;
  /** 负责人昵称，逗号分隔 */
  owners: string;
  lastActive: string;
  remind: string;
}

/** 带操作的卡片；status 为空是待处理，canAct 为当前用户能操作 */
export type AiActionCard =
  /** 日报 / 周报草稿：receivers 为汇报对象昵称（空时只能打开修改）；status '' / submitted */
  | { card: 'report'; name: string; done: number; unfinished: number; receivers: string; status: string; canAct: boolean }
  /** 定时事项提议：ready 为周期有效能创建；status '' / created / dismissed */
  | { card: 'routine'; name: string; when: string; prompt: string; ready: boolean; status: string; canAct: boolean }
  /** 跟进我派出的事：status '' / reminded / delayed / ignored */
  | (AiCardTask & { card: 'followup'; project: string; overdue: boolean; status: string; delayedTo: string; canAct: boolean })
  /** 项目风险：kind overdue / unowned / idle；status '' / reminded / delayed / claimed，by 为处理人昵称 */
  | (AiCardTask & { card: 'risk'; kind: string; status: string; by: string; delayedTo: string; canAct: boolean })
  /** 已记住 */
  | { card: 'memory'; content: string; forgotten: boolean; canAct: boolean };

export type AiBlock =
  | { t: 'process'; key: string; live: boolean; toolCount: number; failedCount: number; startedAt: number; items: AiRow[] }
  | { t: 'confirm'; key: string; row?: AiRow; risk: boolean; confirm: AiConfirm }
  | { t: 'plan'; key: string; completed: number; finished: boolean; items: { text: string; status: string }[] }
  | { t: 'text'; key: string; live: boolean; blocks: Block[] }
  | AiCard;

export interface ReplyInfo {
  id: number;
  userid: number;
  /** 原消息是 AI 助手时的名字 */
  name: string;
  text: string;
  thumb?: string;
}

export interface Reaction {
  symbol: string;
  count: number;
  mine: boolean;
}

export interface WebMsg {
  id: number;
  /** -1 为 AI 助手 */
  userid: number;
  type: string;
  /** 纯文本摘要 */
  text: string;
  /** 毫秒时间戳 */
  createdAt: number;
  /** 分页边界上才有：更早一条消息的 id，它没取回时中间有缺口；0 为已连上或没有更早的 */
  prevId: number;
  /** 分页边界上才有：更新一条消息的 id，它没取回时中间有缺口；0 为已连上或没有更新的 */
  nextId: number;
  read: boolean;
  body: MsgBody;
  reply: ReplyInfo | null;
  forward: { userid: number } | null;
  reactions: Reaction[];
  replyNum: number;
  /** 标注人，0 为没有标注 */
  tag: number;
  todo: '' | 'todo' | 'done';
  /** 待办消息的未完成、已完成人数（打开待办详情时先按它画骨架） */
  todoCount?: [number, number];
  modified: boolean;
  /** AI 助手的名字 */
  senderName?: string;
  /** 自己发的消息的已读百分比 */
  readPercent?: number;
  /** 自己发的消息的已读、未读人数（打开已读详情时先按它画骨架） */
  readCount?: number;
  unreadCount?: number;
  /** 收到的语音还没播放（红点） */
  unplayed?: boolean;
  /** 自己发的文本消息能否在原生输入栏编辑 */
  editable?: boolean;
  forwardable?: boolean;
  /** 自己刚撤回的消息占位，可以重新编辑 */
  reEdit?: boolean;
  /** AI 员工私聊最后一轮（我发起、已结束）的回复：长按可重新生成 */
  regenerate?: boolean;
  /** 同一轮的文本提问：长按可编辑问题，值为问题原文（不含图片） */
  question?: string;
  /** 译文：label 为目标语言名称 */
  translation?: { label: string; text: string };
}

/** 标题下可筛选的消息类型，空为全部 */
export type MsgFilter = '' | 'tag' | 'todo' | 'image' | 'file' | 'link';

export interface WebDialog {
  id: number;
  name: string;
  type: 'user' | 'group';
  groupType: string;
  /** 群头像，单聊为对方头像 */
  avatar: string;
  people: number;
  /** 单聊真人才有电话按钮 */
  canCall: boolean;
  /** 单聊对方 */
  peerId: number;
  /** @ 我且未读的消息 */
  mentionIds: number[];
  /** AI 机器人单聊才有 */
  ai: WebDialogAi | null;
  /** 输入区可用 AI 生成消息 */
  aiCompose: boolean;
  /** 不能发言时代替输入栏的提示（已是译文），空为可以发言 */
  inputBlock: string;
  /** 键盘回车发送，否则换行 */
  enterSend: boolean;
  /** 输入 / 时可用的机器人命令：机器人管理员会话（多出列表、新建）、自己创建的机器人单聊 */
  botCommands: 'manager' | 'own' | null;
  /** 置顶消息 */
  top: WebDialogTop | null;
  /** 未完成的待办，新的在前 */
  todos: WebTodo[];
  /** 快捷消息 */
  quicks: WebQuick[];
  /** 会话里有的、可筛选的消息类型 */
  msgTypes: Exclude<MsgFilter, ''>[];
  /** 其他会话的未读总数（已格式化，如 999+），没有时为空 */
  otherUnread: string;
  /** 标题旁的标签 */
  tags: WebDialogTag[];
  /** 单聊对方的在线状态，群聊和机器人为 null */
  online: { online: boolean; text: string } | null;
  /** 与服务器的实时连接断开、正在重连 */
  connecting: boolean;
}

export interface WebDialogTop {
  id: number;
  userid: number;
  text: string;
  /** 置顶的人 */
  byUserid: number;
}

export interface WebTodo {
  id: number;
  msgId: number;
  text: string;
  /** 提醒时间（毫秒），没设为 0 */
  remindAt: number;
}

export interface WebQuick {
  key: string;
  label: string;
}

export interface WebDialogTag {
  text: string;
  tone: 'default' | 'success' | 'danger';
}

export interface WebDialogAi {
  /** 可选模型与当前模型 */
  /** group：来源名，菜单按它分组作组标题 */
  models?: { list: { value: string; label: string; group: string }[]; current: string };
  /** 权限模式：当前的和能选的（不超过管理员设的最高允许），员工私聊才有 */
  mode?: { current: AiMode; options: AiMode[] };
  /** 支持新会话 / 历史会话 */
  sessions: boolean;
  /** 打开的分段以外还有未读（历史会话按钮的红点） */
  historyUnread: boolean;
}

export interface WebUser {
  userid: number;
  nickname: string;
  userimg: string;
  bot: boolean;
}

/** 待办名单里的人：未完成的 time 为提醒时间，已完成的为完成时间（毫秒，0 为没有） */
export interface TodoUser extends WebUser {
  time: number;
}

/** 输入栏候选的一项（@ 成员、# 任务、~ 文件、% 报告） */
export interface WebMentionItem {
  id: number;
  name: string;
  /** 右侧的说明，如任务已完成 */
  tip?: string;
  userimg?: string;
  online?: boolean;
  bot?: boolean;
  /** 搜索用：昵称、邮箱、拼音，小写 */
  key?: string;
}

export interface WebMentionSection {
  /** 分组标题，空则不显示 */
  label: string;
  items: WebMentionItem[];
}

/** 会话成员（@ 候选） */
export interface WebMember extends WebUser {
  online: boolean;
  /** 搜索用：昵称、邮箱、拼音，小写 */
  key: string;
}
