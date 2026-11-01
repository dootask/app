/**
 * 网页推送的消息结构，见 docs/chat-rewrite/bridge.md「数据结构」「消息体」
 */

export interface Run {
  text: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  code?: boolean;
  href?: string;
  mention?: 'user' | 'me' | 'task';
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
  indent?: number;
  blocks: Block[];
}

export type Block =
  | { t: 'p'; runs: Run[] }
  | { t: 'h'; level: number; runs: Run[] }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'reasoning'; blocks: Block[] }
  | { t: 'list'; items: ListItem[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'table'; head: boolean; rows: Run[][][] }
  | ImageBlock
  | { t: 'hr' };

export interface SystemPart {
  userid?: number;
  text?: string;
}

export type MsgBody =
  | { kind: 'rich'; blocks: Block[]; long?: boolean; sticker?: boolean }
  | { kind: 'typing' }
  | { kind: 'image' | 'video'; src: string; width: number; height: number; url: string }
  | { kind: 'file'; name: string; ext: string; size: number }
  | { kind: 'record'; url: string; duration: number; text: string }
  | { kind: 'location'; title: string; address: string }
  | { kind: 'meeting'; name: string; ended: boolean }
  | { kind: 'vote'; blocks: Block[]; multiple: boolean; anonymous: boolean; options: { id: string | number; text: string }[]; voted: boolean }
  | { kind: 'wordChain'; blocks: Block[]; example: string; entries: string[] }
  | { kind: 'mergeForward'; title: string; lines: { userid: number; text: string }[]; count: number }
  | { kind: 'template'; title: string }
  | { kind: 'system'; parts: SystemPart[] }
  | { kind: 'unknown' };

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
  tag: boolean;
  todo: '' | 'todo' | 'done';
  modified: boolean;
  /** AI 助手的名字 */
  senderName?: string;
  /** 自己发的消息的已读百分比 */
  readPercent?: number;
  /** 自己发的文本消息能否在原生输入栏编辑 */
  editable?: boolean;
  /** 译文：label 为目标语言名称 */
  translation?: { label: string; text: string };
}

export interface WebDialog {
  id: number;
  name: string;
  type: 'user' | 'group';
  groupType: string;
  people: number;
}

export interface WebUser {
  userid: number;
  nickname: string;
  userimg: string;
}

/** 会话成员（@ 候选） */
export interface WebMember extends WebUser {
  bot: boolean;
  online: boolean;
  /** 搜索用：昵称、邮箱、拼音，小写 */
  key: string;
}
