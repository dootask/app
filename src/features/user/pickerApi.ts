import { shellRequest } from '../shared-webview/shellRpc';
import type { Candidate } from '../dialog/info/api';

/**
 * 人员选择页向网页取数（网页端 resources/web/src/shared-webview/user-picker.ts，协议见 docs/chat-rewrite/bridge.md）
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

/** 可选的对象：成员、会话（成员与群）、只选群 */
export type PickTarget = 'users' | 'dialogs' | 'groups';

/** 限定的成员范围：某项目的成员、不在某项目里的人、某会话的成员 */
export interface PickScope {
  projectId?: number;
  noProjectId?: number;
  dialogId?: number;
}

export interface PickSearch {
  key: string;
  /** 不列机器人 */
  humans: boolean;
  /** 带上离职成员 */
  showDisable?: boolean;
  scope?: PickScope;
}

export const pickerApi = {
  /** 最近联系；dialogs 时为最近会话（含群），groups 时只有群 */
  recents: (humans: boolean, target: PickTarget) => shellRequest<(PickUser | PickGroup)[]>('picker.recents', { humans, target }),
  sources: () => shellRequest<PickSources>('picker.sources'),
  /** 不给 departments、projectId、scope 为全部成员；不含机器人（同网页） */
  members: (params: { departments?: number[]; projectId?: number; scope?: PickScope; page: number }) => shellRequest<MemberPage>('picker.members', params),
  search: (params: PickSearch) => shellRequest<PickUser[]>('picker.search', params),
};

/** 网页选人弹窗交给原生时的配置（userSelect.init，见 bridge.md「网页选人」） */
export interface UserSelectConfig {
  title: string;
  /** 0 为不限，1 为单选 */
  max: number;
  target: PickTarget;
  humans: boolean;
  showDisable: boolean;
  selectAll: boolean;
  /** 限定范围，或给定的名单；null 为全部 */
  scope: PickScope | PickUser[] | null;
  /** 不能取消的（"u:用户id" / "d:会话id"） */
  locked: string[];
  /** 不能选的人 */
  disabled: number[];
  initial: (PickUser | PickGroup)[];
}

export const userSelectApi = {
  init: (session: string) => shellRequest<UserSelectConfig>('userSelect.init', { session }),
  /** 交给网页确认（调用方的 beforeSubmit），不收时为 false，选人页留着 */
  submit: (session: string, keys: string[]) => shellRequest<boolean>('userSelect.submit', { session, keys }),
  close: (session: string) => shellRequest('userSelect.close', { session }),
};
