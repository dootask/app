import { shellRequest } from '../../shared-webview/shellRpc';
import type { UserTag } from '../../user/api';

/**
 * 会话信息页、成员页向网页取数与操作（网页端 utils/sharedWebViewDialogInfo.js，协议见 docs/chat-rewrite/bridge.md）
 */

export interface DialogInfo {
  id: number;
  /** 当前用户 */
  me: number;
  type: 'user' | 'group';
  groupType: string;
  name: string;
  avatar: string;
  /** 单聊对方；tags 为网页缓存里的个性标签（没缓存过为空），先显示再取最新 */
  peer: { userid: number; bot: boolean; tags: UserTag[] } | null;
  people: number;
  ownerId: number;
  deputyIds: number[];
  top: boolean;
  silence: boolean;
  /** 系统群（部门、项目、任务等）不能免打扰 */
  silenceLocked: boolean;
  unread: boolean;
  /** 聊天内容页有内容的分类 */
  mediaTypes: MediaType[];
  /** 项目群、任务群、OKR 群关联的对象，空为没有 */
  linked: 'project' | 'task' | 'okr' | '';
  /** 图片预览的界面语言 */
  language: string;
  color: string;
  colors: { value: string; name: string; primary?: string }[];
  can: {
    avatar: boolean;
    rename: boolean;
    addMember: boolean;
    manageDeputy: boolean;
    transfer: boolean;
    disband: boolean;
    exit: boolean;
    report: boolean;
    createGroup: boolean;
    /** 发匿名消息（单聊真人） */
    anon: boolean;
    /** 修改机器人资料（单聊对方是我的机器人，或管理员管的系统机器人） */
    editBot: boolean;
    /** 修改 AI 机器人提示词 */
    editPrompt: boolean;
  };
}

export interface Member {
  userid: number;
  nickname: string;
  userimg: string;
  bot: boolean;
  online: boolean;
  role: 'owner' | 'deputy' | '';
  /** 搜索用：昵称、邮箱、拼音（小写） */
  key: string;
}

export interface Candidate {
  userid: number;
  nickname: string;
  userimg: string;
  bot: boolean;
}

export interface BotData {
  userid: number;
  name: string;
  avatar: string;
  /** 系统机器人的内置名（为空是用户自建机器人） */
  systemName: string;
  /** 是我的机器人：可改消息保留天数与 Webhook */
  own: boolean;
  clearDay: number;
  webhookUrl: string;
  webhookEvents: string[];
  events: { value: string; label: string }[];
}

export interface BotChanges {
  name?: string;
  image64?: string;
  clearDay?: number;
  webhookUrl?: string;
  webhookEvents?: string[];
}

/** 改设置后网页回的最新信息与提示 */
interface Changed { info: DialogInfo; msg?: string }

/** 上传头像要等图片处理，放宽超时 */
const UPLOAD_TIMEOUT = 60000;

export type MediaType = 'image' | 'file' | 'link' | 'tag' | 'todo';

/** 聊天内容的一条 */
export interface MediaItem {
  id: number;
  /** 发送时间（毫秒） */
  time: number;
  text: string;
  images: { src: string; url: string }[];
  file?: { name: string; ext: string; size: number };
  href?: string;
}

/** 文件分享码（dootask://file/<code>）指向的上传文件 */
export interface LinkedFile {
  id: number;
  url: string;
  name: string;
  size: number;
}

/** 会话内搜索结果 */
export interface SearchedMsg {
  id: number;
  userid: number;
  nickname: string;
  userimg: string;
  bot: boolean;
  text: string;
  /** 发送时间（毫秒） */
  time: number;
}

export const dialogInfoApi = {
  info: (dialogId: number) => shellRequest<DialogInfo>('dialog.info', { dialogId }),
  openLinked: (dialogId: number) => shellRequest<{ leave: boolean }>('dialog.openLinked', { dialogId }),
  setTop: (dialogId: number) => shellRequest<Changed>('dialog.setTop', { dialogId }),
  setSilence: (dialogId: number, silence: boolean) => shellRequest<Changed>('dialog.setSilence', { dialogId, silence }),
  setColor: (dialogId: number, color: string) => shellRequest<Changed>('dialog.setColor', { dialogId, color }),
  markUnread: (dialogId: number) => shellRequest<Changed>('dialog.markUnread', { dialogId }),
  hide: (dialogId: number) => shellRequest<boolean>('dialog.hide', { dialogId }),
  rename: (dialogId: number, name: string) => shellRequest<Changed>('group.rename', { dialogId, name }),
  setAvatar: (dialogId: number, image64: string) => shellRequest<Changed>('group.setAvatar', { dialogId, image64 }, UPLOAD_TIMEOUT),
  members: (dialogId: number) => shellRequest<Member[]>('group.members', { dialogId }),
  candidates: (key: string) => shellRequest<Candidate[]>('group.candidates', { key }),
  addMembers: (dialogId: number, userids: number[]) => shellRequest<{ msg: string }>('group.addMembers', { dialogId, userids }),
  removeMember: (dialogId: number, userid: number) => shellRequest<{ msg: string }>('group.removeMember', { dialogId, userid }),
  setDeputy: (dialogId: number, userid: number, deputy: boolean) => shellRequest<Changed>('group.setDeputy', { dialogId, userid, deputy }),
  transfer: (dialogId: number, userid: number) => shellRequest<Changed>('group.transfer', { dialogId, userid }),
  exit: (dialogId: number) => shellRequest<{ msg: string }>('group.exit', { dialogId }),
  disband: (dialogId: number) => shellRequest<{ msg: string }>('group.disband', { dialogId }),
  openUser: (userid: number) => shellRequest('dialog.openUser', { userid }),
  bot: (dialogId: number) => shellRequest<BotData>('bot.info', { dialogId }),
  saveBot: (dialogId: number, changes: BotChanges) =>
    shellRequest<{ bot: BotData; msg?: string }>('bot.save', { dialogId, ...changes }, changes.image64 ? UPLOAD_TIMEOUT : undefined),
  prompt: (dialogId: number) => shellRequest<{ value: string }>('bot.prompt', { dialogId }),
  savePrompt: (dialogId: number, value: string) => shellRequest<{ msg?: string }>('bot.savePrompt', { dialogId, value }),
  searchMsgs: (dialogId: number, key: string) => shellRequest<SearchedMsg[]>('dialog.searchMsgs', { dialogId, key }),
  media: (dialogId: number, type: MediaType, prevId: number) => shellRequest<{ list: MediaItem[]; prevId: number; language: string }>('dialog.media', { dialogId, type, prevId }),
  /** toast：AI 建议按钮执行成功的提示；external：网页不处理的网址，要用系统打开；file：文件分享码指向的上传文件，要下载后用系统打开（见 openHref） */
  openLink: (href: string) => shellRequest<{ leave: boolean; toast?: string; external?: boolean; file?: LinkedFile | null }>('dialog.openLink', { href }),
  openMicroApp: (config: Record<string, unknown>) => shellRequest<{ leave: boolean }>('dialog.openMicroApp', { config }),
  /** 打开网页的文件详情页（在线预览） */
  openFile: (file: { id: number; name: string; size: number }) => shellRequest<boolean>('dialog.openFile', file),
  /** 文件消息的下载地址（带身份），不依赖会话页 */
  fileUrl: (id: number) => shellRequest<{ url: string }>('dialog.fileUrl', { id }),
  tel: (dialogId: number) => shellRequest<{ tel: string }>('dialog.tel', { dialogId }),
  reportImage: (image64: string) => shellRequest<{ path: string }>('dialog.reportImage', { image64 }, UPLOAD_TIMEOUT),
  report: (dialogId: number, type: number, reason: string, paths: string[]) => shellRequest<boolean>('dialog.report', { dialogId, type, reason, paths }),
  sendAnon: (userid: number, text: string) => shellRequest<{ msg?: string }>('dialog.sendAnon', { userid, text }),
};

/** 群类型名称（与网页群组设置一致） */
export const GROUP_TYPE_TEXTS: Record<string, string> = {
  department: '部门群组',
  project: '项目群组',
  task: '任务群组',
  user: '个人群组',
  all: '全员群组',
  okr: 'OKR群组',
};
