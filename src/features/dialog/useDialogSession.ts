import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { ChatMessage } from '../../../packages/chat-ui/src';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { t } from '../../ui/i18n';
import { takeNativePreload } from '../shared-webview/coordinator';
import { onShellBoot, onShellEvent, shellRequest } from '../shared-webview/shellRpc';
import { sameCompose, type ComposeValue } from './composer/compose';
import type { Emoticon } from './composer/emojiData';
import { deleteRecord, recordBase64, type LocalRecord } from './record';
import type { MsgFilter, ReplyInfo, TodoUser, WebDialog, WebMember, WebMentionSection, WebMsg, WebUser, WordChainEntry } from './message/types';
import { enqueue, inOutbox, isOffline, removeFromOutbox, retryOutbox, useOutbox } from './outbox';
import { cancelUpload, uploadFile, UploadCancelled, type LocalFile, type UploadTarget } from './upload';
import type { MeetingStart } from './MeetingSheet';

/**
 * 原生会话页的数据：经共享 WebView 向网页端 store 取（网页端见 utils/sharedWebViewDialog.js，协议见 docs/chat-rewrite/bridge.md）
 * 网页打开本页时随带缓存里的数据（首屏数据），第一帧即可显示；没有时等打开请求返回，之后由网页推送增量；发送中的消息由原生自己持有，成功后换成网页回传的消息。
 * 文件消息由原生上传（文件在原生侧），成功后把接口返回的消息交给网页存入缓存。
 */

interface DialogUpdate {
  session: string;
  dialog?: WebDialog;
  users?: WebUser[];
  upsert?: WebMsg[];
  remove?: number[];
  /** 打开后的最新一页已取回 */
  synced?: boolean;
  /** 随 synced：打开时的第一条未读 */
  unreadOne?: number;
  /** 换了筛选：随这批已缓存的同类消息到达 */
  filter?: MsgFilter;
  error?: string;
}

interface OpenResult {
  userId: number;
  dialog: WebDialog | null;
  users: WebUser[];
  msgs: WebMsg[];
  draft: ComposeValue;
  /** 网页当前语言（原生预览页用） */
  language: string;
  /** 长按菜单的表情条 */
  emojis: string[];
}

export interface SendOptions {
  /** 回复的消息 */
  reply?: ReplyInfo;
  /** auto：与网页一样按内容判断是否 Markdown */
  format?: 'auto' | 'md' | 'text';
  /** 无声发送：对方不响铃 */
  silence?: boolean;
}

/** 本地待发送的内容 */
export type LocalContent = { kind: 'text'; text: string } | { kind: 'file'; file: LocalFile } | { kind: 'record'; record: LocalRecord };

/** 列表里一条消息的数据：网页的消息（编辑提交中时 updating），或本地待发送的文本、文件、语音 */
export type MsgData =
  | { msg: WebMsg; updating: boolean; busy: boolean; pending?: undefined }
  | { msg?: undefined; local: LocalContent; reply?: ReplyInfo; pending: 'sending' | 'failed' };

/** 系统消息（标注、置顶、通知等）的 authorId：不属于任何人，也不与前后消息连成一组 */
export const SYSTEM_AUTHOR = 'system';

interface Pending {
  localId: string;
  content: { kind: 'text'; value: ComposeValue } | Exclude<LocalContent, { kind: 'text' }>;
  options: SendOptions;
  createdAt: number;
  failed: boolean;
}

interface State {
  opened: boolean;
  userId: number;
  dialog: WebDialog | null;
  users: Record<number, WebUser>;
  msgs: Map<number, WebMsg>;
  pending: Pending[];
  /** 发出的消息 id → 它发送中时的 localId：列表沿用作行键，发送中换成发出的消息时行不重挂 */
  sentKeys: ReadonlyMap<number, string>;
  /** 编辑提交中的消息 */
  updating: ReadonlySet<number>;
  /** 转文字、翻译中的消息 */
  busy: ReadonlySet<number>;
  /** 首次打开时网页里的草稿 */
  draft: ComposeValue | null;
  language: string;
  emojis: string[];
  synced: boolean;
  /** 打开时的第一条未读，之后边看边已读也不变 */
  unreadOne: number;
  error: string | null;
}

type Update = Omit<DialogUpdate, 'session'>;

/** 发送类请求的应答：差量与发出的消息 id */
interface SentReply {
  update: Update;
  id: number;
}

type Action =
  | { type: 'open'; result: OpenResult }
  | { type: 'update'; update: Update }
  | { type: 'error'; message: string }
  | { type: 'pending'; item: Pending }
  | { type: 'sent'; localId: string; update: Update; id?: number }
  | { type: 'failed'; localId: string }
  | { type: 'discard'; localId: string }
  | { type: 'updating'; id: number; on: boolean; update?: Update }
  | { type: 'busy'; id: number; on: boolean }
  | { type: 'emojis'; emojis: string[] };

const initialState: State = {
  opened: false, userId: 0, dialog: null, users: {}, msgs: new Map(), pending: [], sentKeys: new Map(), updating: new Set(), busy: new Set(), draft: null, language: '', emojis: [], synced: false, unreadOne: 0, error: null,
};

function applyUpdate(state: State, update: Update): State {
  let { msgs, users, dialog, synced, unreadOne, error } = state;
  if (update.upsert?.length || update.remove?.length) {
    msgs = new Map(msgs);
    update.upsert?.forEach((msg) => msgs.set(msg.id, msg));
    update.remove?.forEach((id) => msgs.delete(id));
  }
  if (update.users?.length) {
    users = { ...users };
    update.users.forEach((user) => {
      users[user.userid] = user;
    });
  }
  if (update.dialog) dialog = update.dialog;
  if (update.synced) {
    unreadOne ||= update.unreadOne ?? 0;
    synced = true;
  }
  if (update.error) error = update.error;
  return { ...state, msgs, users, dialog, synced, unreadOne, error };
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'open': {
      const { result } = action;
      // 网页重新加载后重新打开：沿用本地待发送的消息，草稿、未读分割线只取第一次的
      return applyUpdate(
        { ...initialState, opened: true, userId: result.userId, language: result.language, emojis: result.emojis, pending: state.pending, draft: state.draft ?? result.draft, unreadOne: state.unreadOne },
        { dialog: result.dialog ?? undefined, users: result.users, upsert: result.msgs },
      );
    }
    case 'update':
      return applyUpdate(state, action.update);
    case 'error':
      return { ...state, error: action.message };
    case 'pending':
      return { ...state, pending: [...state.pending.filter((p) => p.localId !== action.item.localId), action.item] };
    case 'sent': {
      const { localId, id } = action;
      const sentKeys = localId && id ? new Map(state.sentKeys).set(id, localId) : state.sentKeys;
      return applyUpdate({ ...state, pending: state.pending.filter((p) => p.localId !== localId), sentKeys }, action.update);
    }
    case 'failed':
      return { ...state, pending: state.pending.map((p) => (p.localId === action.localId ? { ...p, failed: true } : p)) };
    case 'discard':
      return { ...state, pending: state.pending.filter((p) => p.localId !== action.localId) };
    case 'updating': {
      const updating = new Set(state.updating);
      if (action.on) updating.add(action.id);
      else updating.delete(action.id);
      const next = { ...state, updating };
      return action.update ? applyUpdate(next, action.update) : next;
    }
    case 'busy': {
      const busy = new Set(state.busy);
      if (action.on) busy.add(action.id);
      else busy.delete(action.id);
      return { ...state, busy };
    }
    case 'emojis':
      return { ...state, emojis: action.emojis };
  }
}

/**
 * 按 id 倒序切成连续的段：相邻两条之间有分页缺口（跳到过不在缓存里的消息）时断开
 * 段内的 prevId / nextId 只在边界上出现，指向的消息已取回即为连上
 */
function segmentsOf(msgs: Map<number, WebMsg>): WebMsg[][] {
  const segments: WebMsg[][] = [];
  let current: WebMsg[] = [];
  [...msgs.values()].sort((a, b) => b.id - a.id).forEach((msg) => {
    const newer = current[current.length - 1];
    if (newer && ((newer.prevId > 0 && newer.prevId !== msg.id) || (msg.nextId > 0 && msg.nextId !== newer.id))) {
      segments.push(current);
      current = [];
    }
    current.push(msg);
  });
  if (current.length > 0) segments.push(current);
  return segments;
}

let sessionSeq = 0;
// 从启动时刻起编号：断网排队的消息跨 App 重启保留，编号不能与之重复
let localSeq = Date.now();

/** 草稿停止输入后多久保存 */
const DRAFT_DELAY = 500;

/** 退出时不在底部的会话：下次打开回到这条（App 运行期间有效） */
const lastPositions = new Map<number, number>();

/**
 * thread 为回复线程的根消息：只看它与它的回复，发出的都回复它（0 为整个会话）
 */
export function useDialogSession(dialogId: number, thread = 0) {
  const [session] = useState(() => `${Date.now().toString(36)}-${++sessionSeq}`);
  const [state, dispatch] = useReducer(reducer, null, () => {
    const data = thread > 0 ? null : takeNativePreload<OpenResult>('dialog', 'dialogId', dialogId);
    return data ? reducer(initialState, { type: 'open', result: data }) : initialState;
  });
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [loadingNewer, setLoadingNewer] = useState(false);
  /** 显示这条消息所在的段；null 为最新的段 */
  const [focus, setFocus] = useState<number | null>(null);
  /** 按消息类型筛选（标题下的类型条），空为全部；filtering 为第一页取回前 */
  const [filter, setFilterValue] = useState<MsgFilter>('');
  const [filtering, setFiltering] = useState(false);
  /** 最后一次要换的筛选（网页还没推来时界面仍是旧的） */
  const requested = useRef<MsgFilter>('');
  const applied = useRef<MsgFilter>('');

  // 换段（跳转、回到最新）时作废还在路上的分页：它们的结果照常进缓存，只是不再管加载状态
  const generation = useRef(0);
  const loading = useRef({ earlier: false, newer: false });
  const resetLoading = useCallback(() => {
    generation.current += 1;
    loading.current = { earlier: false, newer: false };
    setLoadingEarlier(false);
    setLoadingNewer(false);
  }, []);
  /** 换到网页已推来的筛选（换筛选也是换段） */
  const applyFilter = useCallback((type: MsgFilter) => {
    applied.current = type;
    resetLoading();
    setFocus(null);
    setFilterValue(type);
    setFiltering(!!type);
  }, [resetLoading]);

  // 草稿：停止输入后保存，离开页面时立即保存未保存的
  const draftRef = useRef<{ saved: ComposeValue | null; next: ComposeValue | null; timer?: ReturnType<typeof setTimeout> }>({ saved: null, next: null });
  const flushDraft = useCallback(() => {
    const draft = draftRef.current;
    clearTimeout(draft.timer);
    if (!draft.next || (draft.saved && sameCompose(draft.saved, draft.next))) return;
    draft.saved = draft.next;
    shellRequest('dialog.saveDraft', { session, ...draft.next }).catch(() => {});
  }, [session]);
  const saveDraft = useCallback((value: ComposeValue) => {
    const draft = draftRef.current;
    draft.next = value;
    clearTimeout(draft.timer);
    draft.timer = setTimeout(flushDraft, DRAFT_DELAY);
  }, [flushDraft]);
  useEffect(() => {
    if (state.draft && !draftRef.current.saved) draftRef.current.saved = state.draft;
  }, [state.draft]);

  useEffect(() => {
    let alive = true;
    const open = () => {
      shellRequest<OpenResult>('dialog.open', { session, dialogId, thread })
        .then((result) => alive && dispatch({ type: 'open', result }))
        .catch((error: Error) => alive && dispatch({ type: 'error', message: error.message }));
    };
    const offUpdate = onShellEvent<DialogUpdate>('dialog.update', ({ session: target, filter: type, ...update }) => {
      if (!alive || target !== session) return;
      // 换筛选和这批消息同一次提交，免得先拿旧消息按新筛选画一遍；连点时只认最后一次
      if (type !== undefined && type === requested.current) applyFilter(type);
      dispatch({ type: 'update', update });
    });
    // 网页在后台做完的操作（如定位签到）出错时的提示
    const offNotice = onShellEvent<{ session: string; message: string }>('dialog.notice', ({ session: target, message }) => {
      if (alive && target === session && message) showToast({ message, type: 'error' });
    });
    // 网页重新加载后会话订阅已丢失，重新打开（筛选随之失效）
    const offBoot = onShellBoot(() => {
      requested.current = '';
      applied.current = '';
      setFilterValue('');
      open();
    });
    open();
    return () => {
      alive = false;
      offUpdate();
      offNotice();
      offBoot();
      flushDraft();
      shellRequest('dialog.close', { session }).catch(() => {});
    };
  }, [session, dialogId, thread, flushDraft, applyFilter]);

  // 列表只显示一段连续的消息：默认最新的段，跳转后为目标所在的段（目标被删除时回到最新）
  const segments = useMemo(() => segmentsOf(state.msgs), [state.msgs]);
  const windowMsgs = useMemo(
    () => (focus === null ? null : segments.find((segment) => segment.some((m) => m.id === focus))) ?? segments[0] ?? [],
    [segments, focus],
  );
  const latest = windowMsgs === (segments[0] ?? windowMsgs);
  const outbox = useOutbox(dialogId, thread);
  // 按时间倒序：发送中的在最前（只在最新的段显示），其后是网页的消息
  const messages = useMemo<ChatMessage<MsgData>[]>(() => {
    const own = String(state.userId);
    // 断网排队中的显示为发送中，排队超时的显示为失败
    const queued: Pending[] = outbox.map((item) => ({
      localId: item.localId,
      content: { kind: 'text', value: item.value },
      options: { reply: item.reply, format: item.format, silence: item.silence },
      createdAt: item.createdAt,
      failed: item.failed,
    }));
    const pending = latest ? [...state.pending, ...queued].sort((a, b) => b.createdAt - a.createdAt).map((p) => ({
      id: p.localId,
      createdAt: p.createdAt,
      authorId: own,
      data: {
        local: p.content.kind === 'text' ? { kind: 'text' as const, text: p.content.value.text } : p.content,
        reply: p.options.reply,
        pending: p.failed ? 'failed' as const : 'sending' as const,
      },
    })) : [];
    return [
      ...pending,
      ...windowMsgs.map((m) => ({
        id: String(m.id),
        key: state.sentKeys.get(m.id),
        createdAt: m.createdAt,
        authorId: m.body.kind === 'system' ? SYSTEM_AUTHOR : String(m.userid),
        data: { msg: m, updating: state.updating.has(m.id), busy: state.busy.has(m.id) },
      })),
    ];
  }, [windowMsgs, latest, state.pending, state.sentKeys, outbox, state.updating, state.busy, state.userId]);

  const oldest = windowMsgs[windowMsgs.length - 1];
  const newest = windowMsgs[0];
  const hasEarlier = state.synced && !!oldest && oldest.prevId > 0;
  const hasNewer = !latest;

  const page = useCallback((edge: 'earlier' | 'newer', method: string, params: Record<string, number>) => {
    if (loading.current[edge]) return;
    const gen = generation.current;
    const setLoading = edge === 'earlier' ? setLoadingEarlier : setLoadingNewer;
    loading.current[edge] = true;
    setLoading(true);
    shellRequest(method, { session, ...params })
      .catch(() => {})
      .finally(() => {
        if (gen !== generation.current) return;
        loading.current[edge] = false;
        setLoading(false);
      });
  }, [session]);
  const loadEarlier = useCallback(() => {
    if (oldest) page('earlier', 'dialog.loadEarlier', { prevId: oldest.prevId });
  }, [oldest, page]);
  const loadNewer = useCallback(() => {
    // 边界标记缺失（如相邻消息已删除）时从下一个 id 起取
    if (newest) page('newer', 'dialog.loadNewer', { nextId: newest.nextId || newest.id + 1 });
  }, [newest, page]);

  /** 切到消息所在的段，不在缓存里时先取它前后的一页；resolve 是否找到（已删除的找不到），之后由调用方滚过去 */
  const jumpTo = useCallback(async (id: number) => {
    if (!state.msgs.has(id) && !(await shellRequest<boolean>('dialog.loadAround', { session, id }))) return false;
    resetLoading();
    setFocus(id);
    return true;
  }, [state.msgs, session, resetLoading]);

  /** 换筛选，取回第一页后 resolve；界面上的筛选等网页推来同类消息时再换 */
  const setFilter = useCallback(async (type: MsgFilter) => {
    if (type === requested.current) return;
    requested.current = type;
    try {
      await shellRequest('dialog.filter', { session, type });
    } catch (error) {
      if (type !== requested.current) return;
      requested.current = applied.current;
      showToast({ message: (error as Error).message, type: 'error' });
    } finally {
      if (type === requested.current) setFiltering(false);
    }
  }, [session]);

  // 回到最新：换成最新的段，提交后 resolve，列表再滚到底
  const latestResolver = useRef<(() => void) | null>(null);
  useEffect(() => {
    latestResolver.current?.();
    latestResolver.current = null;
  }, [focus]);
  const jumpToLatest = useCallback(() => new Promise<void>((resolve) => {
    resetLoading();
    if (focus === null) {
      resolve();
      return;
    }
    latestResolver.current = resolve;
    setFocus(null);
  }), [focus, resetLoading]);

  // @我 的消息：看到第一条未读时服务端把它之后的都标为已读，会话的 mentionIds 随之清空（K6）。
  // 这里记下本次打开出现过的，看到了（出现在可视区或跳过去）才划掉，按钮才能逐条跳；线程里不跳
  const [mentionIds, setMentionIds] = useState<number[]>([]);
  const mentionsRef = useRef(mentionIds);
  useEffect(() => {
    mentionsRef.current = mentionIds;
  }, [mentionIds]);
  const mentionsPassed = useRef(new Set<number>());
  const serverMentions = thread ? undefined : state.dialog?.mentionIds;
  useEffect(() => {
    const added = (serverMentions ?? []).filter((id) => !mentionsPassed.current.has(id) && !mentionsRef.current.includes(id));
    if (added.length > 0) setMentionIds((prev) => [...prev, ...added].sort((a, b) => a - b));
  }, [serverMentions]);
  const passMentions = useCallback((ids: number[]) => {
    const passed = ids.filter((id) => mentionsRef.current.includes(id));
    if (passed.length === 0) return;
    passed.forEach((id) => mentionsPassed.current.add(id));
    setMentionIds((prev) => prev.filter((id) => !passed.includes(id)));
  }, []);

  // 已读只报看到的：可视区内、App 在前台、打开定位完成之后（定位前列表还停在最新一页）。网页端合并后批量请求
  const visible = useRef<number[]>([]);
  const reading = useRef(false);
  const reported = useRef(new Set<number>());
  const stateRef = useRef(state);
  const reportVisible = useCallback(() => {
    if (!reading.current || AppState.currentState !== 'active') return;
    const { msgs, userId } = stateRef.current;
    const ids = visible.current.filter((id) => {
      const msg = msgs.get(id);
      if (!msg || msg.read || msg.userid === userId || reported.current.has(id)) return false;
      reported.current.add(id);
      return true;
    });
    if (ids.length > 0) shellRequest('dialog.read', { session, ids }).catch(() => {});
    passMentions(visible.current);
  }, [session, passMentions]);
  // 消息的内容变化不会触发可见回调：刚同步回来、已看到的这条才变成未读时也要报
  useEffect(() => {
    stateRef.current = state;
    reportVisible();
  }, [state, reportVisible]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', reportVisible);
    return () => sub.remove();
  }, [reportVisible]);
  const onVisibleChange = useCallback((ids: string[]) => {
    // 卸载时列表会回调一次空列表，不能覆盖退出前的位置
    if (ids.length === 0) return;
    visible.current = ids.map(Number).filter((id) => id > 0);
    reportVisible();
  }, [reportVisible]);
  const startReading = useCallback(() => {
    reading.current = true;
    reportVisible();
  }, [reportVisible]);

  // 退出时记下位置：在底部（看得到最新一条）就清掉
  const newestId = useRef(0);
  useEffect(() => {
    newestId.current = hasNewer ? 0 : (newest?.id ?? 0);
  }, [hasNewer, newest]);
  useEffect(() => () => {
    if (!reading.current || thread > 0) return;
    const seen = visible.current;
    if (seen.length === 0 || seen.includes(newestId.current)) lastPositions.delete(dialogId);
    else lastPositions.set(dialogId, Math.min(...seen));
  }, [dialogId, thread]);

  /** inFlight：已交给网页发送、还没回应的文本与语音（可请网页中止）；cancelled 为用户取消了的，结果不再理会 */
  const inFlight = useRef(new Set<string>());
  const cancelled = useRef(new Set<string>());

  const send = useCallback((value: ComposeValue, options: SendOptions = {}, localId = `local-${++localSeq}`) => {
    const createdAt = Date.now();
    dispatch({ type: 'pending', item: { localId, content: { kind: 'text', value }, options, createdAt, failed: false } });
    const { reply, format, silence } = options;
    inFlight.current.add(localId);
    shellRequest<SentReply>('msg.sendText', { session, localId, ...value, format, silence, replyId: thread || reply?.id })
      .finally(() => inFlight.current.delete(localId))
      .then(({ update, id }) => dispatch({ type: 'sent', localId, update, id }))
      .catch((error: Error) => {
        if (cancelled.current.delete(localId)) return;
        if (isOffline(error)) {
          // 网络不通：转入排队，连上后自动补发
          dispatch({ type: 'discard', localId });
          enqueue({ localId, dialogId, thread, value, reply, format, silence, createdAt });
          return;
        }
        dispatch({ type: 'failed', localId });
        // 行内只写「发送失败」，具体原因（如接口拒绝）在这里告诉用户
        if (error.message) showToast({ message: error.message, type: 'error' });
      });
  }, [session, dialogId, thread]);

  const sendEmoticon = useCallback((emoticon: Emoticon, { reply }: SendOptions = {}) => {
    const { asset, name, src } = emoticon;
    shellRequest<{ update: Update }>('msg.sendText', { session, emoticon: { asset, name, src }, replyId: thread || reply?.id })
      .then(({ update }) => dispatch({ type: 'update', update }))
      .catch((error: Error) => showToast({ message: error.message || t('发送失败'), type: 'error' }));
  }, [session, thread]);

  const sendRecord = useCallback((record: LocalRecord, options: SendOptions = {}, localId = `local-${++localSeq}`) => {
    dispatch({ type: 'pending', item: { localId, content: { kind: 'record', record }, options, createdAt: Date.now(), failed: false } });
    recordBase64(record.uri)
      .then((base64) => {
        // 读文件时被取消：不再发
        if (cancelled.current.has(localId)) throw new Error('');
        inFlight.current.add(localId);
        return shellRequest<SentReply>('msg.sendRecord', { session, localId, base64, duration: record.duration, replyId: thread || options.reply?.id })
          .finally(() => inFlight.current.delete(localId));
      })
      .then(({ update, id }) => {
        dispatch({ type: 'sent', localId, update, id });
        deleteRecord(record.uri);
      })
      .catch((error: Error) => {
        if (cancelled.current.delete(localId)) return;
        dispatch({ type: 'failed', localId });
        // 行内只写「发送失败」，具体原因（如接口拒绝）在这里告诉用户
        if (error.message) showToast({ message: error.message, type: 'error' });
      });
  }, [session, thread]);

  /** 录音转文字（translate 为语言代码时翻译成该语言），失败时 reject（错误信息由调用方提示） */
  const convertRecord = useCallback(async (record: LocalRecord, translate = '') => {
    const base64 = await recordBase64(record.uri);
    return shellRequest<string>('msg.convertRecord', { session, base64, duration: record.duration, translate });
  }, [session]);

  // 上传请求在页面内只取一次；网页重新加载后请求头（如 fd）会变，重新取
  const targetRef = useRef<Promise<UploadTarget> | null>(null);
  useEffect(() => onShellBoot(() => {
    targetRef.current = null;
  }), []);
  const uploadTarget = useCallback(() => {
    targetRef.current ??= shellRequest<UploadTarget>('msg.uploadTarget', { session }).catch((error: unknown) => {
      targetRef.current = null;
      throw error;
    });
    return targetRef.current;
  }, [session]);

  /** 失败时 reject 原因（取消时为 UploadCancelled）；占位已标为失败或移除 */
  const upload = useCallback(async (file: LocalFile, options: SendOptions, localId: string, createdAt: number) => {
    dispatch({ type: 'pending', item: { localId, content: { kind: 'file', file }, options, createdAt, failed: false } });
    let data: unknown;
    try {
      const target = await uploadTarget();
      data = await uploadFile(localId, file, target, thread || (options.reply?.id ?? 0));
    } catch (error) {
      dispatch(error instanceof UploadCancelled ? { type: 'discard', localId } : { type: 'failed', localId });
      throw error;
    }
    // 传完消息就已发出；网页没接上（如刚重新加载）时只移除占位，消息随会话重新打开回来
    const sent = await shellRequest<SentReply>('msg.fileSent', { session, data }).catch(() => null);
    dispatch(sent ? { type: 'sent', localId, ...sent } : { type: 'discard', localId });
  }, [session, thread, uploadTarget]);

  /** 文件大小上限（字节） */
  const uploadLimit = useCallback(() => uploadTarget().then((target) => target.maxSize), [uploadTarget]);

  /** 发送文件（每个一条消息）；有失败时 reject 第一个原因（取消的不算），由调用方提示 */
  const sendFiles = useCallback(async (files: LocalFile[], options: SendOptions = {}) => {
    const now = Date.now();
    const results = await Promise.allSettled(files.map((file, index) => upload(file, options, `local-${++localSeq}`, now + index)));
    const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected' && !(r.reason instanceof UploadCancelled));
    if (failure) throw failure.reason;
  }, [upload]);

  const resend = useCallback((localId: string) => {
    if (inOutbox(localId)) {
      retryOutbox(localId);
      return Promise.resolve();
    }
    const item = state.pending.find((p) => p.localId === localId);
    if (!item) return Promise.resolve();
    if (item.content.kind === 'text') {
      send(item.content.value, item.options, localId);
      return Promise.resolve();
    }
    if (item.content.kind === 'record') {
      sendRecord(item.content.record, item.options, localId);
      return Promise.resolve();
    }
    return upload(item.content.file, item.options, localId, item.createdAt).catch((error: unknown) => {
      if (!(error instanceof UploadCancelled)) throw error;
    });
  }, [state.pending, send, sendRecord, upload]);

  /** 取消上传中的文件，或丢弃发送失败的消息 */
  const discard = useCallback((localId: string) => {
    cancelUpload(localId);
    removeFromOutbox(localId);
    const item = state.pending.find((p) => p.localId === localId);
    if (item?.content.kind === 'record') deleteRecord(item.content.record.uri);
    dispatch({ type: 'discard', localId });
  }, [state.pending]);

  /**
   * 取消发送中的消息，返回 false 表示已经发出（来不及取消）
   * - 断网排队中的：撤出队列（正在补发的先请网页中止，补发已完成则算发出）
   * - 文本、语音：已交给网页的请网页中止请求，语音还在读文件的读完不再发（上传中的文件用 discard）
   */
  const cancelSend = useCallback(async (localId: string) => {
    if (inOutbox(localId)) {
      await shellRequest('msg.cancelSend', { localId }).catch(() => false);
      if (!inOutbox(localId)) return false;
    } else {
      cancelled.current.add(localId);
      const aborted = !inFlight.current.has(localId) || await shellRequest<boolean>('msg.cancelSend', { localId }).catch(() => false);
      if (!aborted) {
        cancelled.current.delete(localId);
        return false;
      }
    }
    discard(localId);
    return true;
  }, [discard]);

  /** 提交编辑；失败时 reject（错误信息由调用方提示） */
  const edit = useCallback(async (id: number, value: ComposeValue, options: Omit<SendOptions, 'reply'> = {}) => {
    dispatch({ type: 'updating', id, on: true });
    try {
      const { update } = await shellRequest<{ update: Update }>('msg.sendText', { session, ...value, ...options, updateId: id });
      dispatch({ type: 'updating', id, on: false, update });
    } catch (error) {
      dispatch({ type: 'updating', id, on: false });
      throw error;
    }
  }, [session]);

  /** 编辑消息时放进输入栏的内容；md 为 Markdown 原文 */
  const editContent = useCallback(
    (id: number) => shellRequest<ComposeValue & { md: boolean }>('msg.editContent', { session, id }),
    [session],
  );

  /** 撤回的消息重新编辑时放回输入栏的内容 */
  const withdrawnContent = useCallback(
    (id: number) => shellRequest<ComposeValue & { md: boolean }>('msg.withdrawnContent', { session, id }),
    [session],
  );

  /** 用网页的文件详情页打开文件消息 */
  const openFile = useCallback((id: number) => shellRequest<boolean>('msg.openFile', { session, id }), [session]);

  /** 表情回应（再点同一个取消）；失败时 reject */
  const react = useCallback(async (id: number, symbol: string) => {
    const { emojis } = await shellRequest<{ emojis: string[] }>('msg.react', { session, id, symbol });
    dispatch({ type: 'emojis', emojis });
  }, [session]);

  /** 转文字、翻译：结果随消息推送，进行中气泡显示加载；失败时 reject */
  const runBusy = useCallback(async (id: number, method: 'msg.voice2text' | 'msg.translate', params?: object) => {
    dispatch({ type: 'busy', id, on: true });
    try {
      await shellRequest(method, { session, id, ...params });
    } finally {
      dispatch({ type: 'busy', id, on: false });
    }
  }, [session]);
  const voice2text = useCallback((id: number) => runBusy(id, 'msg.voice2text'), [runBusy]);
  /** 翻译：language 为改用的语言（之后都用它），force 为重新翻译 */
  const translate = useCallback(
    (id: number, options?: { language?: string; force?: boolean }) => runBusy(id, 'msg.translate', options),
    [runBusy],
  );
  const hideTranslation = useCallback((id: number) => shellRequest('msg.translate', { session, id, hide: true }), [session]);
  const forward = useCallback(
    (ids: number[], options: { merge: boolean; targets: string[]; showSource: boolean; message: string; aiNew?: boolean; aiUserids: number[] }) => (
      shellRequest<{ msg: string }>('msg.forward', { session, ids, ...options })
    ),
    [session],
  );
  const translateLanguages = useCallback(
    () => shellRequest<{ languages: { value: string; label: string }[]; active: string }>('msg.translateLanguages'),
    [],
  );

  /** 置顶 / 取消置顶；失败时 reject */
  const toggleTop = useCallback((id: number) => shellRequest('msg.top', { session, id }), [session]);
  const todoDone = useCallback((id: number) => shellRequest('dialog.todoDone', { session, id }), [session]);
  const readList = useCallback((id: number) => shellRequest<{ read: WebUser[]; unread: WebUser[] }>('msg.readList', { session, id }), [session]);
  const reactionUsers = useCallback((id: number, symbol: string) => shellRequest<WebUser[]>('msg.reactionUsers', { session, id, symbol }), [session]);
  const openUser = useCallback((userid: number) => shellRequest('dialog.openUser', { userid }), []);
  /** 点快捷消息；resolve 是否发出了消息（定位签到在网页后台发） */
  const sendQuick = useCallback(async (key: string) => {
    const { update } = await shellRequest<{ update?: Update }>('dialog.quick', { session, key });
    if (update) dispatch({ type: 'sent', localId: '', update });
    return !!update;
  }, [session]);
  /** 卡片消息（投票、接龙）的请求：网页发出后把差异送回来 */
  const cardRequest = useCallback(async (method: string, params: Record<string, unknown>) => {
    const { update } = await shellRequest<{ update: Update }>(method, { session, ...params });
    dispatch({ type: 'sent', localId: '', update });
  }, [session]);
  const voteCreate = useCallback(
    (vote: { text: string; list: { id: number; text: string }[]; multiple: boolean; anonymous: boolean }) => cardRequest('dialog.voteCreate', vote),
    [cardRequest],
  );
  const vote = useCallback(
    (id: number, type: 'vote' | 'again' | 'finish', options?: (string | number)[]) => cardRequest('msg.vote', { id, type, vote: options }),
    [cardRequest],
  );
  const wordChainList = useCallback(
    (id?: number) => shellRequest<{ text: string; list: WordChainEntry[]; nickname: string }>('msg.wordChainList', { session, id }),
    [session],
  );
  const wordChainSend = useCallback(
    (id: number | undefined, text: string, list: WordChainEntry[]) => cardRequest('msg.wordChainSend', { id, text, list }),
    [cardRequest],
  );
  const checkTodo = useCallback(
    (id: number, index: number, checked: boolean) => cardRequest('msg.checked', { id, index, checked }),
    [cardRequest],
  );
  /** 进会议（会议页由网页打开到原生会议页上），进入后 resolve，失败时 reject */
  const meetingJoin = useCallback(
    (id: number, tracks: MeetingStart['tracks']) => shellRequest('msg.meetingJoin', { session, id, tracks }),
    [session],
  );
  /** 按会议频道 ID 进会议（快捷菜单「加入会议」） */
  const meetingJoinById = useCallback(
    (meetingid: string, tracks: MeetingStart['tracks']) => shellRequest('dialog.meetingJoin', { session, meetingid, tracks }),
    [session],
  );
  const meetingStart = useCallback((start: MeetingStart) => shellRequest('dialog.meetingStart', { session, ...start }), [session]);
  /** 标注 / 取消标注；失败时 reject */
  const tag = useCallback((id: number) => shellRequest('msg.tag', { session, id }), [session]);
  const favorited = useCallback((id: number) => shellRequest<boolean>('msg.favorited', { session, id }), [session]);
  /** 收藏 / 取消收藏，resolve 结果、提示与当前备注 */
  const favorite = useCallback(
    (id: number) => shellRequest<{ favorited: boolean; msg: string; remark: string }>('msg.favorite', { session, id }),
    [session],
  );
  /** 修改收藏备注：网页弹输入框（$A.modalInput，即原生输入弹窗），保存结果由网页提示 */
  const favoriteRemark = useCallback((id: number, remark: string) => shellRequest('msg.favoriteRemark', { session, id, remark }), [session]);
  /** 撤回自己的消息；失败时 reject */
  const withdraw = useCallback((id: number) => shellRequest('msg.withdraw', { session, id }), [session]);
  const played = useCallback((id: number) => shellRequest('msg.played', { session, id }), [session]);
  /** 文件消息的下载地址（带身份）与文件名 */
  const fileUrl = useCallback((id: number) => shellRequest<{ url: string; name: string }>('msg.download', { session, id }), [session]);
  /** 用文本消息新建任务：取消息正文（HTML）作新建任务的描述 */
  const newTask = useCallback((id: number) => shellRequest<{ content: string }>('msg.newTask', { session, id }), [session]);
  /** 设待办时可一键勾选的人 */
  const todoQuick = useCallback(
    (id: number) => shellRequest<{ quick: number[] }>('msg.todoOptions', { session, id }).then(({ quick }) => quick),
    [session],
  );
  /** 设待办（all 所有成员 / user 指定成员）或取消待办，resolve 提示语；remind 见 bridge.md */
  const setTodo = useCallback(
    (id: number, todo: { type: 'all' | 'user' | 'cancel'; userids?: number[]; remind?: string }) => (
      shellRequest<{ msg: string }>('msg.todo', { session, id, ...todo })
    ),
    [session],
  );
  /** 待办名单：未完成的带提醒时间，已完成的带完成时间 */
  const todoList = useCallback(
    (id: number) => shellRequest<{ undone: TodoUser[]; done: TodoUser[] }>('msg.todoList', { session, id }),
    [session],
  );
  /** 设置或取消（remind 为空）某人的待办提醒，resolve 提示语与新的提醒时间；remind 见 bridge.md */
  const todoRemind = useCallback(
    (id: number, userid: number, remind: string) => shellRequest<{ msg: string; time: number }>('msg.todoRemind', { session, id, userid, remind }),
    [session],
  );

  /** 输入栏候选：@ 只取群外成员（exclude 为群内成员），其余取任务、文件、报告 */
  const mentionSource = useCallback((char: string, query: string, exclude: number[]) => (
    shellRequest<WebMentionSection[]>('dialog.mentionSource', { session, char, query, exclude })
  ), [session]);

  const membersRef = useRef<Promise<WebMember[]> | null>(null);
  /** 会话成员（@ 候选），页面内只取一次 */
  const loadMembers = useCallback(() => {
    membersRef.current ??= shellRequest<WebMember[]>('dialog.members', { session }).catch((error: unknown) => {
      membersRef.current = null;
      throw error;
    });
    return membersRef.current;
  }, [session]);

  return {
    session,
    opened: state.opened,
    userId: state.userId,
    dialog: state.dialog,
    mentionIds,
    passMentions,
    users: state.users,
    draft: state.draft,
    language: state.language,
    emojis: state.emojis,
    error: state.error,
    synced: state.synced,
    unreadOne: state.unreadOne,
    /** 上次退出时的位置 */
    lastPosition: thread > 0 ? 0 : lastPositions.get(dialogId) ?? 0,
    onVisibleChange,
    startReading,
    toggleTop,
    todoDone,
    readList,
    reactionUsers,
    openUser,
    sendQuick,
    messages,
    hasEarlier,
    loadingEarlier,
    loadEarlier,
    hasNewer,
    loadingNewer,
    loadNewer,
    jumpTo,
    jumpToLatest,
    filter,
    filtering,
    setFilter,
    send,
    sendRecord,
    convertRecord,
    uploadLimit,
    sendFiles,
    resend,
    discard,
    cancelSend,
    edit,
    editContent,
    withdrawnContent,
    openFile,
    react,
    voice2text,
    translate,
    hideTranslation,
    translateLanguages,
    forward,
    tag,
    favorited,
    favorite,
    favoriteRemark,
    withdraw,
    played,
    fileUrl,
    newTask,
    todoQuick,
    setTodo,
    todoList,
    todoRemind,
    loadMembers,
    mentionSource,
    sendEmoticon,
    saveDraft,
    voteCreate,
    vote,
    wordChainList,
    wordChainSend,
    checkTodo,
    meetingJoin,
    meetingJoinById,
    meetingStart,
  };
}

export type DialogSession = ReturnType<typeof useDialogSession>;
