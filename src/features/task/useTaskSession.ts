import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';

import type { Block, WebUser } from '../dialog/message/types';
import { takeNativePreload } from '../shared-webview/coordinator';
import { onShellBoot, onShellEvent, shellRequest } from '../shared-webview/shellRpc';
import type { CustomField } from './api';

/**
 * 原生任务详情页的数据：经共享 WebView 订阅网页端 store 里的任务（网页端见 utils/sharedWebViewTaskSession.js，
 * 协议见 docs/chat-rewrite/bridge.md「任务」）。网页打开本页时随带缓存里的数据（首屏数据），第一帧即可显示；
 * 没有时等订阅返回，之后由网页推送变化。
 */

/** 工作流状态；status 为 start / progress / test / end */
export interface TaskFlow {
  id: number;
  name: string;
  color: string;
  status: string;
}

export interface TaskFile {
  id: number;
  name: string;
  ext: string;
  size: number;
  path: string;
  thumb: string;
  userid: number;
  createdAt: number;
}

export interface Subtask {
  id: number;
  name: string;
  completeAt: number;
  startAt: number;
  endAt: number;
  flow: TaskFlow | null;
  owners: number[];
}

export interface RelatedTask {
  id: number;
  name: string;
  projectId: number;
  projectName: string;
  columnName: string;
  completeAt: number;
  archivedAt: number;
  flow: TaskFlow | null;
  /** 本任务提到了它 */
  mention: boolean;
  /** 它提到了本任务 */
  mentionedBy: boolean;
}

/** 时间均为毫秒时间戳，0 为未设置 */
export interface WebTask {
  id: number;
  name: string;
  projectId: number;
  projectName: string;
  columnId: number;
  columnName: string;
  color: string;
  completeAt: number;
  archivedAt: number;
  startAt: number;
  endAt: number;
  flow: TaskFlow | null;
  priority: { name: string; color: string; level: number } | null;
  tags: { name: string; color: string }[];
  owners: number[];
  assists: number[];
  /** 1 项目人员 / 2 任务人员 / 3 指定成员 */
  visibility: number;
  visibilityUsers: number[];
  /** 重复周期，空为不重复 */
  loop: string;
  loopAt: number;
  msgNum: number;
  dialogId: number;
  fileNum: number;
  /** 部门只读：只能看不能改 */
  readonly: boolean;
  /** 所属项目已删除 / 已归档 */
  projectInvalid: '' | 'deleted' | 'archived';
  files: TaskFile[];
  subtasks: Subtask[];
  related: RelatedTask[];
  employee: TaskEmployee;
  customFields?: CustomField[];
}

export type TaskEmployeeStatus = 'working' | 'review' | 'help' | 'failed';

/** 交给 AI 员工：当前指派（没交为 null）与能交给的员工（已有指派、不能交时为空） */
export interface TaskEmployee {
  assignment: {
    userid: number;
    name: string;
    avatar: string;
    /** 指派人 */
    assigner: number;
    status: TaskEmployeeStatus;
    /** 没做成的原因 */
    error: string;
  } | null;
  options: { userid: number; name: string; avatar: string }[];
}

/** 可选的任务颜色：value 存进任务的 color（空为默认），swatch 为菜单里的色点 */
export interface TaskColor {
  name: string;
  value: string;
  swatch: string;
}

interface WatchResult {
  taskId: number;
  /** 打开的是子任务：所在主任务里要定位的子任务 */
  focusId: number;
  /** 网页点了「领取任务」：打开后弹出领取 */
  receive: boolean;
  userId: number;
  /** 网页的当前语言（日历用） */
  language: string;
  /** 系统设置的任务默认开始、结束时刻，如 ['09:00', '18:00'] */
  defaultTime: [string, string];
  colorList: TaskColor[];
  /** 系统设置开启了流转记录 */
  handoff: boolean;
  /** null：任务已不在（被删除） */
  task: WebTask | null;
  /** 描述（块结构），null 为还没取回 */
  content: Block[] | null;
  users: WebUser[];
}

interface TaskUpdate {
  session: string;
  task?: WebTask | null;
  content?: Block[];
  users?: WebUser[];
  error?: string;
}

export interface TaskState {
  /** 已打开（拿到过数据） */
  opened: boolean;
  taskId: number;
  focusId: number;
  userId: number;
  language: string;
  defaultTime: [string, string];
  colorList: TaskColor[];
  handoff: boolean;
  task: WebTask | null;
  content: Block[] | null;
  users: Record<number, WebUser>;
  /** 打开失败（任务不存在、无权限等），或打开后刷新失败 */
  error: string | null;
  /** 网页要求弹出领取的次数（变化即弹出） */
  receiveSeq: number;
}

type Action =
  | { type: 'open'; result: WatchResult }
  | { type: 'update'; update: Omit<TaskUpdate, 'session'> }
  | { type: 'error'; message: string }
  | { type: 'receive' };

const initialState: TaskState = { opened: false, taskId: 0, focusId: 0, userId: 0, language: '', defaultTime: ['09:00', '18:00'], colorList: [], handoff: false, task: null, content: null, users: {}, error: null, receiveSeq: 0 };

function withUsers(users: Record<number, WebUser>, list: WebUser[] | undefined) {
  if (!list?.length) return users;
  const next = { ...users };
  list.forEach((user) => {
    next[user.userid] = user;
  });
  return next;
}

function reducer(state: TaskState, action: Action): TaskState {
  switch (action.type) {
    case 'open': {
      const { result } = action;
      // 网页重新加载后重新打开：沿用第一次的定位目标
      return {
        opened: true,
        taskId: result.taskId,
        focusId: state.focusId || result.focusId,
        userId: result.userId,
        language: result.language,
        defaultTime: result.defaultTime,
        colorList: result.colorList,
        handoff: result.handoff,
        task: result.task,
        content: result.content ?? state.content,
        users: withUsers(state.users, result.users),
        error: null,
        receiveSeq: state.receiveSeq + (result.receive ? 1 : 0),
      };
    }
    case 'update': {
      const { update } = action;
      return {
        ...state,
        task: update.task !== undefined ? update.task : state.task,
        content: update.content ?? state.content,
        users: withUsers(state.users, update.users),
        error: update.error ?? state.error,
      };
    }
    case 'error':
      return { ...state, error: action.message };
    case 'receive':
      return { ...state, receiveSeq: state.receiveSeq + 1 };
  }
}

let sessionSeq = 0;

export interface TaskSession extends TaskState {
  /** 下拉刷新：重新取任务，取回任务本身后 resolve */
  refresh: () => Promise<unknown>;
}

/** id 可为子任务：打开它的主任务并定位到它（见 focusId） */
export function useTaskSession(id: number): TaskSession {
  const [session] = useState(() => `task-${Date.now().toString(36)}-${++sessionSeq}`);
  const [state, dispatch] = useReducer(reducer, id, (taskId) => {
    const data = takeNativePreload<Omit<WatchResult, 'receive'>>('task', 'taskId', taskId);
    return data ? reducer(initialState, { type: 'open', result: { ...data, receive: false } }) : initialState;
  });

  useEffect(() => {
    let alive = true;
    const open = () => {
      shellRequest<WatchResult>('task.watch', { session, id })
        .then((result) => alive && dispatch({ type: 'open', result }))
        .catch((error: Error) => alive && dispatch({ type: 'error', message: error.message }));
    };
    const offUpdate = onShellEvent<TaskUpdate>('task.update', ({ session: target, ...update }) => {
      if (alive && target === session) dispatch({ type: 'update', update });
    });
    const offReceive = onShellEvent<{ session: string }>('task.receive', ({ session: target }) => {
      if (alive && target === session) dispatch({ type: 'receive' });
    });
    // 网页重新加载后订阅已丢失，重新订阅
    const offBoot = onShellBoot(open);
    open();
    return () => {
      alive = false;
      offUpdate();
      offReceive();
      offBoot();
      shellRequest('task.unwatch', { session }).catch(() => {});
    };
  }, [session, id]);

  const refresh = useCallback(() => shellRequest('task.refresh', { session }), [session]);
  return useMemo(() => ({ ...state, refresh }), [state, refresh]);
}
