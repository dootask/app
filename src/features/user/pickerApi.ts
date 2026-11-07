import { shellRequest } from '../shared-webview/shellRpc';
import type { Candidate } from '../dialog/info/api';

/**
 * 人员选择页向网页取数（网页端 utils/sharedWebViewUserPicker.js，协议见 docs/chat-rewrite/bridge.md）
 */

/** 列表里的一个人：ai 为 AI 机器人，sub 为部门（没有时为职位或邮箱），az 为拼音首字母，self 为自己 */
export interface PickUser extends Candidate {
  ai: boolean;
  sub: string;
  az: string;
  self: boolean;
}

/** 选会话时的群：match 为搜索用的名字与拼音（小写） */
export interface PickGroup {
  dialogId: number;
  name: string;
  avatar: string;
  groupType: string;
  people: number;
  match: string;
}

export interface PickDepartment {
  id: number;
  name: string;
  level: number;
  /** 含下级部门的人数 */
  count: number;
  /** 含下级部门的 ID */
  ids: number[];
}

export interface PickProject {
  id: number;
  name: string;
  userids: number[];
}

export interface PickSources {
  total: number;
  departments: PickDepartment[];
  projects: PickProject[];
}

export interface MemberPage {
  list: PickUser[];
  page: number;
  last: number;
  total: number;
}

export const pickerApi = {
  /** dialogs 时为最近会话（含群） */
  recents: (humans: boolean, dialogs: boolean) => shellRequest<(PickUser | PickGroup)[]>('picker.recents', { humans, dialogs }),
  sources: () => shellRequest<PickSources>('picker.sources'),
  /** 不给 departments、projectId 为全部成员；不含机器人（同网页） */
  members: (params: { departments?: number[]; projectId?: number; page: number }) => shellRequest<MemberPage>('picker.members', params),
  search: (key: string, humans: boolean) => shellRequest<PickUser[]>('picker.search', { key, humans }),
};
