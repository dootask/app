import { shellRequest } from '../shared-webview/shellRpc';
import type { Candidate } from '../dialog/info/api';
import type { MeetingStart } from '../dialog/MeetingSheet';

/**
 * 用户资料页、标签页、共同群组页向网页取数与操作（网页端 utils/sharedWebViewUser.js，协议见 docs/chat-rewrite/bridge.md）
 */

export interface UserTag {
  id: number;
  name: string;
  /** 我是否认可过 */
  recognized: boolean;
  recognitions: number;
  creator: string;
  canEdit: boolean;
  canDelete: boolean;
}

export interface UserProfile {
  userid: number;
  self: boolean;
  nickname: string;
  userimg: string;
  bot: boolean;
  /** AI 员工 */
  ai: boolean;
  online: { online: boolean; text: string };
  profession: string;
  department: string;
  email: string;
  tel: string;
  /** 能否与其聊天 */
  chat: boolean;
  language: string;
}

/** 资料里要另外请求的部分（网络），先于它显示基本资料 */
export interface UserProfileMore {
  birthday: string;
  introduction: string;
  /** 前几个标签（按认可数），总数见 tagTotal */
  tags: UserTag[];
  tagTotal: number;
  /** 共同群组数（自己则为我的群组数） */
  groups: number;
  /** 能否看其参与的项目与任务 */
  works: boolean;
}

export interface CommonGroup {
  id: number;
  name: string;
  avatar: string;
  groupType: string;
  people: number;
}

export interface WorkCounts { project: number; todo: number; done: number }

/** 其参与的项目；role 为其在项目里的身份 */
export interface WorkProject {
  id: number;
  name: string;
  role: 'owner' | 'deputy' | 'member';
  taskDone: number;
  taskTotal: number;
}

/** 其参与的任务 */
export interface WorkTask {
  id: number;
  name: string;
  complete: boolean;
  flowName: string;
  flowStatus: string;
  flowColor: string;
  /** 是负责人（否则为协作） */
  owner: boolean;
  project: string;
  /** 截止时间（已格式化），空为没有 */
  end: string;
  overdue: boolean;
}

/** 任务身份筛选：1 负责、0 协作、null 全部 */
export type WorkOwner = 1 | 0 | null;

interface Page<T> { list: T[]; hasMore: boolean }

interface Tags { list: UserTag[]; total: number; msg?: string }

export const userApi = {
  /** 基本资料（网页缓存里有就不请求） */
  profile: (userid: number) => shellRequest<UserProfile>('user.profile', { userid }),
  profileMore: (userid: number) => shellRequest<UserProfileMore>('user.profileMore', { userid }),
  tags: (userid: number) => shellRequest<Tags>('user.tags', { userid }),
  tagAdd: (userid: number, name: string) => shellRequest<Tags>('user.tagAdd', { userid, name }),
  tagUpdate: (userid: number, tagId: number, name: string) => shellRequest<Tags>('user.tagUpdate', { userid, tagId, name }),
  tagDelete: (userid: number, tagId: number) => shellRequest<Tags>('user.tagDelete', { userid, tagId }),
  tagRecognize: (userid: number, tagId: number) => shellRequest<Tags>('user.tagRecognize', { userid, tagId }),
  groups: (userid: number, page: number) => shellRequest<Page<CommonGroup>>('user.groups', { userid, page }),
  workCounts: (userid: number, owner: WorkOwner) => shellRequest<WorkCounts>('user.workCounts', { userid, owner }),
  workProjects: (userid: number, page: number) => shellRequest<Page<WorkProject>>('user.workProjects', { userid, page }),
  workTasks: (userid: number, done: boolean, owner: WorkOwner, page: number) =>
    shellRequest<Page<WorkTask>>('user.workTasks', { userid, done, owner, page }),
  /** 打开项目（网页页面，叠一层打开；去不了叠层时 leave 为真，要退出原生页） */
  openProject: (projectId: number) => shellRequest<{ leave: boolean }>('user.openProject', { projectId }),
  openDialog: (dialogId: number) => shellRequest('user.openDialog', { dialogId }),
  /** 建群（自己总在群里），返回新会话 ID；带头像时上传要更久 */
  createGroup: (group: { userids: number[]; name: string; image64?: string }) =>
    shellRequest<{ dialogId: number; msg?: string }>('user.createGroup', group, group.image64 ? 60000 : undefined),
  /** 自己的基本信息，取不到为 null */
  self: () => shellRequest<Candidate | null>('user.self'),
  /** 一组用户的基本信息（网页的「创建群组」带来的预选成员），取不到的不返回 */
  basics: (userids: number[]) => shellRequest<Candidate[]>('user.basics', { userids }),
  /** 新会议（不在会话里发起），进入会议后 resolve */
  meetingStart: ({ name, userids, tracks }: MeetingStart) => shellRequest('user.meetingStart', { name, userids, tracks }),
  /** 按会议频道 ID 加入，进入会议后 resolve */
  meetingJoin: ({ meetingId, tracks }: MeetingStart) => shellRequest('user.meetingJoin', { meetingid: meetingId, tracks }),
  /** 会议里邀请成员（经会议机器人发给对方），resolve 为成功提示 */
  meetingInvite: (meetingId: string, userids: number[]) => shellRequest<string>('user.meetingInvite', { meetingid: meetingId, userids }),
  /** 会议邀请链接 */
  meetingLink: (meetingId: string) => shellRequest<string>('user.meetingLink', { meetingid: meetingId }),
  /** 打开与其的单聊 */
  chat: (userid: number) => shellRequest('dialog.openUser', { userid }),
};
