import { BlurTargetView } from 'expo-blur';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import {
  Captions, CircleX, Copy, Eye, Flag, FlagOff, Forward, ImageDown, Languages, Link, ListChecks, ListTodo, ListX, MessagesSquare, Pencil, Phone, Pin, PinOff, Reply, RotateCw, Share2, SquarePlus, Star, StarOff, TextSelect, Trash2, Undo2,
} from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';

import { ChatView, measureInWindow, type ChatViewHandle, type MessageRenderInfo, type ScrollToBottomInfo } from '../../../packages/chat-ui/src';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showDialog } from '../../ui/Dialog';
import { t, useTranslations } from '../../ui/i18n';
import { spacing, typography, useColors } from '../../ui/tokens';
import { openMediaPreview } from '../media';
import { claimNativeOpen } from '../shared-webview/coordinator';
import { useBackToWeb } from '../shared-webview/useBackToWeb';
import { dialogInfoApi } from './info/api';
import { prefetchDialogInfo } from './info/infoCache';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { openUserProfile } from '../user/openUserProfile';
import { preloadContentPreview, startTaskAdd } from '../task/addForm';
import { TaskQuickAdd } from '../task/TaskQuickAdd';
import { DIALOG_AI_TEXTS, useDialogAi } from './ai/useDialogAi';
import type { MenuItem } from '../../ui/ActionSheet';
import { MessageMenu, type MessageMenuRequest } from './MessageMenu';
import { BARS_TEXTS, DialogBars, QuickBar, TodoSheet, UserListSheet } from './bars';
import { COMPOSER_TEXTS, useDialogComposer } from './composer/DialogComposer';
import { cancelDownload, FILE_ACTION_TEXTS, isAbort, openWithSystem, saveToAlbum, shareFile } from './fileActions';
import {
  ChatHeader, COMPOSER_ROW_HEIGHT, createChatStyles, DayLabel, HeaderAvatar, IconButton, InputBlockBar, LoadingSpinner, MentionJump, NewMsgDivider, PARTS_TEXTS, rowSpacing, ScrollToBottom, type ViewRef,
} from './parts';
import { bubbleTones, createRowStyles, MessageRow, MyTodosContext, ROW_TEXTS, type RowContext } from './message/MessageRow';
import type { PressTarget } from './message/bubbleLongPress';
import { galleryItems } from './message/gallery';
import { openLocation } from './message/openLocation';
import type { RichHandlers } from './message/RichText';
import type { Block, WebMsg, WebUser } from './message/types';
import { useRunPress } from './message/useRunPress';
import { stopVoice, toggleVoice } from './message/voice';
import { MEETING_SHEET_TEXTS, MeetingSheet } from './MeetingSheet';
import { TODO_DETAIL_TEXTS, TodoDetailSheet } from './TodoDetailSheet';
import { TODO_SET_TEXTS, TodoSetSheet } from './TodoSetSheet';
import { FORWARD_TEXTS, ForwardSheet } from './ForwardSheet';
import { SELECTION_TEXTS, SelectFrame, SelectionBar, useMsgSelection } from './MessageSelection';
import { TEXT_READER_TEXTS, TextReader } from './TextReader';
import { TRANSLATE_TEXTS, TranslateSheet } from './TranslateSheet';
import { useDialogSession, type MsgData } from './useDialogSession';
import { aiModeColor, aiModeName } from '../ai/ModelModeSheet';

/** 打开会话页时直接弹出的发起面板 */
export type ComposeCard = 'vote' | 'wordChain';
/** 当前打开的名单弹窗 */
type Sheet = { kind: 'meeting'; join?: { id: number; name: string } | 'byId' } | { kind: 'todos' } | { kind: 'setTodo'; id: number } | { kind: 'todo'; id: number; counts: [number, number] } | { kind: 'read'; id: number; counts: number[] } | { kind: 'reaction'; id: number; symbol: string; count: number } | { kind: 'translate'; id: number } | { kind: 'text'; text: string } | { kind: 'forward'; ids: number[]; merge: boolean } | { kind: 'newTask' };

const TEXTS = [
  '是否拨打电话给 (*)？', '拨打电话', '取消',
  ...PARTS_TEXTS, ...BARS_TEXTS, ...ROW_TEXTS, ...COMPOSER_TEXTS, ...DIALOG_AI_TEXTS, ...FILE_ACTION_TEXTS, ...TODO_SET_TEXTS, ...TODO_DETAIL_TEXTS, ...MEETING_SHEET_TEXTS, ...TRANSLATE_TEXTS, ...TEXT_READER_TEXTS, ...FORWARD_TEXTS, ...SELECTION_TEXTS, '多选', '转发', '合并转发', '确认转发',
  '群成员 ((*)人)', '加载失败', '暂无消息', '修改备注', '回复', '回复消息', '编辑', '复制', '复制频道ID', '复制成功', '打开失败', '操作失败', '定位失败', '转文字', '翻译', '隐藏翻译', '标注', '取消标注', '(*) 标注了这条消息', '标注人员不存在',
  '收藏', '取消收藏', '撤回', '确定撤回此信息吗？', '取消', '确定', '在线预览', '置顶', '取消置顶', '设待办', '待办详情', '取消待办', '你确定取消待办吗？', '新任务', '重新发送', '删除', '消息没有发出，可以重新发送或删除', '完整对话',
  '取消发送', '消息已发送，不可取消', '复制链接', '复制文本',
] as const;

/** 第一条未读上方留几条上文 */
const UNREAD_CONTEXT = 2;
/** 打开定位后等列表稳定再开始上报已读（可见回调要滚完才更新） */
const LOCATE_DELAY = 1000;
/** 打开时定位最多藏列表多久 */
const LOCATE_TIMEOUT = 3000;

/** 消息体里有没有文字（只有图片、表情的不算） */
function hasText(blocks: Block[]): boolean {
  return blocks.some((block) => {
    switch (block.t) {
      case 'p':
      case 'h':
        return block.runs.some((run) => run.text.trim() !== '');
      case 'quote':
      case 'reasoning':
        return hasText(block.blocks);
      case 'list':
        return block.items.some((item) => hasText(item.blocks));
      case 'code':
        return block.text.trim() !== '';
      case 'table':
        return block.rows.some((row) => row.some((cell) => cell.some((run) => run.text.trim() !== '')));
      default:
        return false;
    }
  });
}

/** 可复制的文字：带文字的文本消息、语音的转文字；摘要（如“[图片]”）不算 */
function copyableText(msg: WebMsg): string {
  const { body } = msg;
  if (body.kind === 'rich') return !body.sticker && hasText(body.blocks) ? msg.text : '';
  if (body.kind === 'ai') return msg.text.trim() ? msg.text : '';
  return body.kind === 'record' ? body.text : '';
}

/** 群聊里对方消息左侧头像占的宽度（头像 32 + 间距 8） */
const LEADING_WIDTH = 40;

const rowStyles = createRowStyles();

/** 消息操作失败：网页给的原因直接提示 */
function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * 原生会话页；thread 为回复线程的根消息，此时只看它与它的回复（0 为整个会话）
 */
export function DialogScreen({ dialogId, msgId, thread, locateAt, compose }: { dialogId: number; msgId: number; thread: number; locateAt: number; compose?: ComposeCard }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const backToWeb = useBackToWeb();
  const colors = useColors();
  const styles = useMemo(() => createChatStyles(colors), [colors]);
  const session = useDialogSession(dialogId, thread);
  const {
    opened, userId, dialog, users, error, messages, hasEarlier, loadingEarlier, loadEarlier, resend, discard, cancelSend, language, openFile, played,
    hasNewer, loadingNewer, loadNewer, jumpTo, jumpToLatest, synced, unreadOne, lastPosition, onVisibleChange, startReading, mentionIds, passMentions,
    emojis, react, voice2text, translate, translateLanguages, forward, hideTranslation, tag, favorited, favorite, favoriteRemark, withdraw,
    toggleTop, todoDone, readList, reactionUsers, openUser, sendQuick, fileUrl, newTask, todoQuick, setTodo, todoList, todoRemind, loadMembers, vote, checkTodo, meetingJoin, meetingJoinById, meetingStart,
    filter, filtering, setFilter,
  } = session;
  const chatRef = useRef<ChatViewHandle>(null);
  const blurTargetRef = useRef<ComponentRef<typeof View>>(null);
  const [menu, setMenu] = useState<MessageMenuRequest | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  // 消息转任务：取回消息内容（带格式的连预览一起取好）再弹半屏新建任务；before 在弹出前执行（如退出多选）
  const openNewTask = useCallback((msgId: number, before?: () => void) => {
    newTask(msgId).then(({ content }) => {
      startTaskAdd({ content });
      return preloadContentPreview(content);
    }).then(() => {
      before?.();
      setSheet({ kind: 'newTask' });
    }).catch(failed);
  }, [newTask]);
  const selection = useMsgSelection(useCallback(() => chatRef.current?.dismissInput(), []));
  const { ids: selected, active: selecting, enter: enterSelection } = selection;

  const isGroup = dialog?.type === 'group';
  // 网页那边会话已载入后预取会话信息，点进群组设置 / 聊天资料首帧就有内容
  useEffect(() => {
    if (opened) prefetchDialogInfo(dialogId);
  }, [opened, dialogId]);
  // 切换或新建了 AI 会话：网页已换成新会话的消息，回到底部
  const onAiReset = useCallback(() => {
    jumpToLatest();
    chatRef.current?.scrollToBottom();
  }, [jumpToLatest]);
  const ai = useDialogAi({ session: session.session, dialog, colors, onReset: onAiReset });
  const { turnItems } = ai;
  const onQuote = useCallback((id: number) => {
    jumpTo(id).then((found) => {
      if (found) chatRef.current?.scrollToMessage(String(id));
      else showToast({ message: t('定位失败'), type: 'error' });
    }).catch(failed);
  }, [jumpTo]);

  // 回调从 ref 读筛选：换筛选时长按菜单、输入面板都不必跟着换、整页重画
  const filterRef = useRef(filter);
  useEffect(() => { filterRef.current = filter; }, [filter]);
  // 筛选时发出消息：回到全部消息（与网页一致）
  const onSent = useCallback(() => {
    if (filterRef.current) void setFilter('');
    chatRef.current?.scrollToBottom();
  }, [setFilter]);
  const extras = useMemo(() => [
    ...(ai.openCompose ? ['ai' as const] : []),
    // 回复线程里只发回复，AI 会话没有这些入口
    ...(!thread && isGroup ? ['vote' as const, 'wordChain' as const] : []),
    ...(!thread && !dialog?.ai ? ['meeting' as const] : []),
    ...(!thread && dialog?.canCall ? ['call' as const, 'anon' as const] : []),
  ], [ai.openCompose, thread, isGroup, dialog?.ai, dialog?.canCall]);
  const callPeer = useCallback(() => {
    showDialog({ title: t('是否拨打电话给 (*)？', dialog?.name ?? ''), buttons: [
      { text: t('取消'), style: 'cancel' },
      {
        text: t('拨打电话'),
        onPress: () => {
          dialogInfoApi.tel(dialogId).then(({ tel }) => Linking.openURL(`tel:${tel}`)).catch((error: unknown) => {
            showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
          });
        },
      },
    ] });
  }, [dialog?.name, dialogId]);
  const openMeeting = useCallback(() => setSheet({ kind: 'meeting' }), []);
  const { composer, accessory, panel, emojiPanel, panelHeights, sheet: composerSheet, openWordChain, openCard, startReply, startEdit, reEdit, replaceText, fillText, getDraft, replyId, quoting } = useDialogComposer({
    session,
    group: isGroup,
    aiBot: !!dialog?.ai,
    colors,
    styles,
    onSent,
    onCompose: ai.openCompose,
    onLocate: onQuote,
    extras,
    onCall: callPeer,
    onMeeting: openMeeting,
    peerId: dialog?.peerId ?? 0,
    enterSend: !!dialog?.enterSend,
    botCommands: dialog?.botCommands ?? null,
  });
  // 不能发言：没有输入栏，也就不能回复
  const inputBlocked = !!dialog?.inputBlock;
  // 带 compose 打开（网页应用页「群投票」「群接龙」）：会话载入后弹出一次；不是群或不能发言时不弹
  const composed = useRef(false);
  useEffect(() => {
    if (!compose || !dialog || composed.current) return;
    composed.current = true;
    if (isGroup && !inputBlocked) openCard(compose);
  }, [compose, dialog, isGroup, inputBlocked, openCard]);

  // 点开媒体时读最新的消息列表，回调本身保持稳定，不因新消息让所有行重画
  const latest = useRef({ messages, language });
  useLayoutEffect(() => {
    latest.current = { messages, language };
  });
  useEffect(() => stopVoice, []);

  const openGallery = useCallback((url: string) => {
    const msgs = latest.current.messages.flatMap((m) => (m.data.msg ? [m.data.msg] : []));
    const items = galleryItems(msgs);
    const forwardable = new Set(msgs.filter((m) => m.forwardable).map((m) => m.id));
    // 更早的图向服务端按页取（从新到旧），只要比已有最早一张还早的；线程里只看线程内的
    let oldest = items[0]?.id ?? Infinity;
    let cursor: number | null = null;
    const loadOlder = async () => {
      while (cursor !== 0) {
        const page = await dialogInfoApi.media(dialogId, 'image', cursor ?? 0);
        cursor = page.prevId;
        const older = page.list.filter((item) => item.id < oldest).reverse().flatMap((item) => item.images.map((image) => image.url));
        if (page.list.length > 0) oldest = Math.min(oldest, ...page.list.map((item) => item.id));
        if (older.length > 0) return { paths: older, ids: older.map(() => undefined) };
      }
      return { paths: [], ids: [] };
    };
    openMediaPreview({
      kind: 'pictures',
      paths: items.map((item) => item.url),
      ids: items.map((item) => (forwardable.has(item.id) ? item.id : undefined)),
      position: Math.max(0, items.findIndex((item) => item.url === url)),
      language: latest.current.language,
      loadOlder: thread ? undefined : loadOlder,
      onForward: (id) => setSheet({ kind: 'forward', ids: [id], merge: false }),
    });
  }, [dialogId, thread]);

  const onPressRun = useRunPress(inputBlocked ? undefined : fillText);
  const handlers = useMemo<RichHandlers>(() => ({
    onPressRun,
    onPressImage: (block) => {
      if (block.url) openGallery(block.url);
    },
  }), [openGallery, onPressRun]);

  const onToggleCheck = useCallback((msg: WebMsg, index: number, checked: boolean) => {
    checkTodo(msg.id, index, checked).catch(failed);
  }, [checkTodo]);

  const onVote = useCallback(
    (msg: WebMsg, type: 'vote' | 'again' | 'finish', options?: (string | number)[]) => vote(msg.id, type, options),
    [vote],
  );

  const onOpen = useCallback((msg: WebMsg) => {
    const { body } = msg;
    if (body.kind === 'meeting') {
      if (!body.ended) setSheet({ kind: 'meeting', join: { id: msg.id, name: body.name } });
    } else if (body.kind === 'location') {
      openLocation(body).catch(failed);
    } else if (body.kind === 'mergeForward') {
      router.push({ pathname: '/dialog-merge', params: { id: msg.id, title: body.title } });
    } else if (body.kind === 'rich' && body.long) {
      router.push({ pathname: '/dialog-long', params: { id: msg.id } });
    } else if (body.kind === 'image') openGallery(body.url);
    else if (body.kind === 'video') openMediaPreview({ kind: 'video', path: body.url, language: latest.current.language });
    else if (body.kind === 'file') {
      // 下载中再点一下是取消
      if (cancelDownload(msg.id)) return;
      fileUrl(msg.id)
        .then(({ url, name }) => openWithSystem(msg.id, url, name, body.size))
        .catch((error: unknown) => !isAbort(error) && showToast({ message: t('打开失败'), type: 'error' }));
    }
    else if (body.kind === 'record') {
      if (msg.unplayed) played(msg.id).catch(() => {});
      // 播完接着播紧挨着的下一条别人发的、还没听过的语音
      let current = msg.id;
      toggleVoice(body.url, () => {
        const msgs = latest.current.messages.flatMap((m) => (m.data.msg ? [m.data.msg] : []));
        const following = msgs[msgs.findIndex((m) => m.id === current) - 1];
        if (following?.body.kind !== 'record' || !following.unplayed) return undefined;
        current = following.id;
        played(current).catch(() => {});
        return following.body.url;
      });
    }
  }, [openGallery, fileUrl, played]);

  /** 发送失败的消息：重新发送、删除或取消（重发结果由消息状态体现，点了就关） */
  const onFailed = useCallback((localId: string) => {
    showDialog({
      title: t('发送失败'),
      message: t('消息没有发出，可以重新发送或删除'),
      buttons: [
        { text: t('重新发送'), onPress: () => { resend(localId).catch((err: Error) => showToast({ message: err.message || t('发送失败'), type: 'error' })); } },
        { text: t('删除'), style: 'destructive', onPress: () => discard(localId) },
        { text: t('取消'), style: 'cancel' },
      ],
    });
  }, [resend, discard]);

  const openTodoList = useCallback((msg: WebMsg) => {
    setSheet({ kind: 'todo', id: msg.id, counts: msg.todoCount ?? [0, 0] });
  }, []);

  const onReact = useCallback((msg: WebMsg, symbol: string) => {
    react(msg.id, symbol).catch(failed);
  }, [react]);

  const openThread = useCallback((msg: WebMsg) => {
    router.push({ pathname: '/dialog', params: { dialogId, threadId: msg.id } });
  }, [dialogId]);

  // 筛选待办时标出哪些是我还没完成的
  // 按消息 id 串比较：会话每次推送都是新数组，名单没变时不换 Set，免得每行消息跟着重画
  const todos = dialog?.todos;
  const myTodoKey = filter === 'todo' && todos ? todos.map((item) => item.msgId).join(',') : '';
  const myTodos = useMemo(() => (myTodoKey ? new Set(myTodoKey.split(',').map(Number)) : undefined), [myTodoKey]);
  // 待办详情里自己那条可直接完成
  const mineTodo = sheet?.kind === 'todo' ? todos?.find((item) => item.msgId === sheet.id) : undefined;

  // 浮起的消息与原行用同一套内容（投票、接龙按钮等都看有没有对应回调才画）；长按、右滑这类手势只挂在原行上，浮层本身不接收触摸
  const previewContext = useMemo<RowContext>(
    () => ({
      colors,
      styles,
      rowStyles,
      tones: bubbleTones(colors),
      group: isGroup,
      users,
      handlers,
      onFailed,
      onDiscard: discard,
      onOpen,
      onVote,
      onToggleCheck: inputBlocked ? undefined : onToggleCheck,
      onWordChain: inputBlocked ? undefined : openWordChain,
      onReact,
      onQuote,
      onReEdit: reEdit,
      onReplies: thread ? undefined : openThread,
      onTranslation: (msg: WebMsg) => setSheet({ kind: 'translate', id: msg.id }),
      onReadList: (msg: WebMsg) => setSheet({ kind: 'read', id: msg.id, counts: [msg.readCount ?? 0, msg.unreadCount ?? 0] }),
      onTodoList: openTodoList,
      onReactionUsers: (msg: WebMsg, symbol: string) => setSheet({ kind: 'reaction', id: msg.id, symbol, count: msg.reactions.find((item) => item.symbol === symbol)?.count ?? 0 }),
      onAvatar: (userid: number) => openUserProfile(userid, users[userid]),
      onTagInfo: (msg: WebMsg) => {
        const name = users[msg.tag]?.nickname;
        showToast(name ? { message: t('(*) 标注了这条消息', name) } : { message: t('标注人员不存在'), type: 'error' });
      },
      ai: ai.actions,
    }),
    [colors, styles, isGroup, users, handlers, onFailed, discard, thread, inputBlocked, onOpen, onVote, onToggleCheck, openWordChain, onReact, onQuote, reEdit, openThread, openTodoList, ai.actions],
  );

  /** 在长按的这条消息旁弹出菜单；返回打开的请求（之后可换菜单项） */
  const openMenu = useCallback(async (info: MessageRenderInfo<MsgData>, row: ViewRef, groups: MenuItem[][], reactions?: MessageMenuRequest['reactions']) => {
    const { x, y, width, height } = await measureInWindow(row);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const request: MessageMenuRequest = {
      anchor: { x, y, width, height },
      align: info.isOwn ? 'right' : 'left',
      inset: spacing.page + (isGroup && !info.isOwn ? LEADING_WIDTH : 0),
      groups,
      // 重画的行带着与上一条的间距，抵掉它才与原位重合
      preview: <View style={{ marginTop: -rowSpacing(info.message, info.older) }}><MessageRow info={info} ctx={previewContext} /></View>,
      reactions,
    };
    setMenu(request);
    return request;
  }, [isGroup, previewContext]);

  /** 长按发送中的消息：复制（文本）、取消发送；发送失败的：重新发送、删除 */
  const onPendingLongPress = useCallback((info: MessageRenderInfo<MsgData>, row: ViewRef) => {
    const { data } = info.message;
    if (!data.pending) return;
    const localId = info.message.id;
    const { local } = data;
    const items: MenuItem[] = [];
    if (local.kind === 'text' && local.text) {
      items.push({
        key: 'copy',
        label: t('复制'),
        icon: Copy,
        onPress: () => {
          Clipboard.setStringAsync(local.text).then(() => showToast({ message: t('复制成功'), type: 'success' })).catch(() => {});
        },
      });
    }
    if (data.pending === 'failed') {
      items.push(
        { key: 'resend', label: t('重新发送'), icon: RotateCw, onPress: () => { resend(localId).catch(failed); } },
        { key: 'delete', label: t('删除'), icon: Trash2, danger: true, onPress: () => discard(localId) },
      );
    } else {
      items.push({
        key: 'cancel',
        label: t('取消发送'),
        icon: CircleX,
        danger: true,
        onPress: () => {
          if (local.kind === 'file') {
            discard(localId);
            return;
          }
          cancelSend(localId).then((done) => !done && showToast({ message: t('消息已发送，不可取消') })).catch(failed);
        },
      });
    }
    void openMenu(info, row, [items]);
  }, [openMenu, resend, discard, cancelSend]);

  const onLongPress = useCallback((info: MessageRenderInfo<MsgData>, row: ViewRef, target?: PressTarget) => {
    const { msg } = info.message.data;
    if (!msg) {
      onPendingLongPress(info, row);
      return;
    }
    const { body } = msg;
    const copyText = copyableText(msg);
    const translatable = copyText !== '' || (body.kind === 'record' && body.text !== '');
    // 下载要一会儿，先提示；成功后有提示语的再提示一次
    const runDownload = (task: () => Promise<void>, done?: string) => {
      showToast({ message: t('下载中...') });
      task().then(() => done && showToast({ message: done, type: 'success' })).catch(failed);
    };
    const build = (isFavorited: boolean): MenuItem[][] => {
      // ① 最常用：回复、复制、存取文件
      // 线程里发的都是回复，不用再选
      const main: MenuItem[] = thread || inputBlocked ? [] : [{ key: 'reply', label: t('回复'), icon: Reply, onPress: () => startReply(msg) }];
      // 筛选时看这条在完整对话里的上下文
      if (filterRef.current) main.unshift({ key: 'context', label: t('完整对话'), icon: MessagesSquare, onPress: () => void setFilter('').then(() => onQuote(msg.id)) });
      if (msg.forwardable) {
        main.push({ key: 'forward', label: t('转发'), icon: Forward, onPress: () => setSheet({ kind: 'forward', ids: [msg.id], merge: false }) });
      }
      // 按在链接上：先给复制链接，复制消息文字改叫复制文本（同网页）
      const link = target?.link;
      if (link) {
        main.push({
          key: 'copy-link',
          label: t('复制链接'),
          icon: Link,
          onPress: () => {
            Clipboard.setStringAsync(link).then(() => showToast({ message: t('复制成功'), type: 'success' })).catch(() => {});
          },
        });
      }
      if (copyText) {
        main.push({
          key: 'copy',
          label: link ? t('复制文本') : t('复制'),
          icon: Copy,
          onPress: () => {
            Clipboard.setStringAsync(copyText).then(() => showToast({ message: t('复制成功'), type: 'success' })).catch(() => {});
          },
        });
        main.push({ key: 'select', label: t('选择文本'), icon: TextSelect, onPress: () => setSheet({ kind: 'text', text: copyText }) });
      }
      if (body.kind === 'meeting') {
        // 复制不带分隔空格的原始 ID，粘贴到「加入会议」可直接用
        main.push({
          key: 'copy-meeting',
          label: t('复制频道ID'),
          icon: Copy,
          onPress: () => {
            Clipboard.setStringAsync(body.meetingId).then(() => showToast({ message: t('复制成功'), type: 'success' })).catch(() => {});
          },
        });
      }
      if (body.kind === 'image' || body.kind === 'video') {
        main.push(
          { key: 'save', label: t('保存到相册'), icon: ImageDown, onPress: () => runDownload(() => saveToAlbum(msg.id, body.url), t('已保存到相册')) },
          { key: 'share', label: t('分享'), icon: Share2, onPress: () => runDownload(() => shareFile(msg.id, body.url)) },
        );
      }
      if (body.kind === 'file') {
        main.push(
          // 系统里没有能打开的应用时，网页的文件详情页可以在线预览
          { key: 'view', label: t('在线预览'), icon: Eye, onPress: () => openFile(msg.id).catch(failed) },
          {
            key: 'share',
            label: t('分享'),
            icon: Share2,
            // 进度显示在气泡上，不再提示下载中
            onPress: () => fileUrl(msg.id)
              .then(({ url, name }) => shareFile(msg.id, url, name, body.size))
              .catch((error: unknown) => !isAbort(error) && failed(error)),
          },
        );
      }
      if (msg.forwardable) {
        main.push({ key: 'select-many', label: t('多选'), icon: ListChecks, onPress: () => enterSelection(msg.id) });
      }
      // ② 处理这条消息
      const manage: MenuItem[] = [];
      if (info.isOwn && msg.editable) manage.push({ key: 'edit', label: t('编辑'), icon: Pencil, onPress: () => startEdit(msg) });
      manage.push(...turnItems(msg));
      if (info.isOwn) {
        manage.push({
          key: 'withdraw',
          label: t('撤回'),
          icon: Undo2,
          danger: true,
          onPress: () => showDialog({ title: t('确定撤回此信息吗？'), buttons: [
            { text: t('取消'), style: 'cancel' },
            { text: t('撤回'), style: 'destructive', onPress: () => withdraw(msg.id).catch(failed) },
          ] }),
        });
      }
      const topped = dialog?.top?.id === msg.id;
      manage.push(
        { key: 'top', label: t(topped ? '取消置顶' : '置顶'), icon: topped ? PinOff : Pin, onPress: () => toggleTop(msg.id).catch(failed) },
        { key: 'tag', label: t(msg.tag ? '取消标注' : '标注'), icon: msg.tag ? FlagOff : Flag, onPress: () => tag(msg.id).catch(failed) },
        ...(msg.todo
          ? [
            { key: 'todoList', label: t('待办详情'), icon: ListChecks, onPress: () => openTodoList(msg) },
            {
              key: 'todo',
              label: t('取消待办'),
              icon: ListX,
              onPress: () => showDialog({ title: t('你确定取消待办吗？'), buttons: [
                { text: t('取消'), style: 'cancel' },
                { text: t('确定'), style: 'destructive', onPress: () => setTodo(msg.id, { type: 'cancel' }).then((res) => showToast({ message: res.msg, type: 'success' })).catch(failed) },
              ] }),
            },
          ]
          : [{ key: 'todo', label: t('设待办'), icon: ListTodo, onPress: () => setSheet({ kind: 'setTodo', id: msg.id }) }]),
        {
          key: 'favorite',
          label: t(isFavorited ? '取消收藏' : '收藏'),
          icon: isFavorited ? StarOff : Star,
          onPress: () => favorite(msg.id).then((res) => {
            if (!res.favorited) {
              showToast({ message: res.msg, type: 'success' });
              return;
            }
            // 同网页：收藏后提示里带「修改备注」
            showToast({ message: res.msg, type: 'success', duration: 5000 }, { label: t('修改备注'), onPress: () => favoriteRemark(msg.id, res.remark).catch(failed) });
          }).catch(failed),
        },
      );
      if (msg.type === 'text') {
        manage.push({
          key: 'newTask',
          label: t('新任务'),
          icon: SquarePlus,
          onPress: () => openNewTask(msg.id),
        });
      }
      // ③ 理解这条消息
      const extra: MenuItem[] = [];
      if (translatable) {
        extra.push(msg.translation
          ? { key: 'translate', label: t('隐藏翻译'), icon: Languages, onPress: () => hideTranslation(msg.id).catch(failed) }
          : { key: 'translate', label: t('翻译'), icon: Languages, onPress: () => translate(msg.id).catch(failed) });
      }
      if (body.kind === 'record' && !body.text) {
        extra.push({ key: 'voice2text', label: t('转文字'), icon: Captions, onPress: () => voice2text(msg.id).catch(failed) });
      }
      return [main, manage, extra].filter((group) => group.length > 0);
    };
    const reactions = {
      emojis,
      mine: msg.reactions.filter((reaction) => reaction.mine).map((reaction) => reaction.symbol),
      onPick: (symbol: string) => onReact(msg, symbol),
    };
    void openMenu(info, row, build(false), reactions).then((request) => {
      // 收藏状态要查询：先按未收藏显示，查到已收藏且菜单还开着时换成取消收藏
      favorited(msg.id).then((isFavorited) => {
        if (isFavorited) setMenu((current) => (current === request ? { ...request, groups: build(true) } : current));
      }).catch(() => {});
    });
  }, [
    thread, setFilter, onQuote, inputBlocked, enterSelection, dialog?.top?.id, emojis, startReply, startEdit, openFile, fileUrl, toggleTop, setTodo, openTodoList, openNewTask,
    voice2text, translate, hideTranslation, tag, favorited, favorite, favoriteRemark, withdraw, onReact, openMenu, onPendingLongPress, turnItems,
  ]);

  // 打开时定位一次（最新一页同步完才做，否则同步回来的数据会把位置冲掉）：
  // 指定的消息 > 第一条未读（上方留 2 条）> 上次退出的位置 > 底部。定位完才开始上报已读。
  // 要定位时列表先藏起来，定位完再淡入，免得先露出底部、换数据、按估算高度滚动再校正，连跳几下
  const positioned = useRef(false);
  const [located, setLocated] = useState(false);
  const listHidden = !located && !error && !!(msgId || lastPosition || (synced && unreadOne));
  useEffect(() => {
    if (!(synced || error) || positioned.current) return;
    positioned.current = true;
    const target = msgId || unreadOne || lastPosition;
    if (!target) {
      startReading();
      return;
    }
    // 兜底：定位迟迟不结束也不能一直看不到列表
    const reveal = setTimeout(() => setLocated(true), LOCATE_TIMEOUT);
    const options = msgId ? { animated: false } : { animated: false, highlight: false, above: unreadOne ? UNREAD_CONTEXT : 0 };
    jumpTo(target).then((found) => {
      if (found) return chatRef.current?.scrollToMessage(String(target), options);
      if (msgId) showToast({ message: t('定位失败'), type: 'error' });
    }).catch(() => {}).finally(() => {
      clearTimeout(reveal);
      setLocated(true);
      setTimeout(startReading, LOCATE_DELAY);
    });
  }, [synced, error, msgId, unreadOne, lastPosition, jumpTo, startReading]);

  // 搜索页点结果退回本页：每次点击 locateAt 都不同，同一条消息也能再定位
  useEffect(() => {
    if (locateAt && msgId) onQuote(msgId);
  }, [locateAt, msgId, onQuote]);

  // 离开本页（返回、侧滑返回、打开别的页面）时收起键盘，否则键盘会留在下一页上
  useFocusEffect(useCallback(() => () => {
    void KeyboardController.dismiss();
  }, []));

  // 正在看的会话又被网页打开（如点了它的推送）：留在本页，带消息的就地定位
  useFocusEffect(useCallback(() => {
    if (thread) return undefined;
    return claimNativeOpen('dialog', (params) => {
      if (Number(params.dialogId) !== dialogId) return false;
      const target = Number(params.msgId) || 0;
      if (target) router.setParams({ msgId: String(target), locateAt: String(Date.now()) });
      if ((params.compose === 'vote' || params.compose === 'wordChain') && isGroup && !inputBlocked) openCard(params.compose);
      return true;
    });
  }, [dialogId, thread, isGroup, inputBlocked, openCard]));

  // 从最早一条没看过的 @我 开始逐条跳，跳过的不再跳（消息已被删除时也不会卡住）
  const jumpToMention = useCallback(() => {
    const next = mentionIds[0];
    if (!next) return;
    passMentions([next]);
    onQuote(next);
  }, [mentionIds, passMentions, onQuote]);

  const rowContext = useMemo<RowContext>(
    () => ({ ...previewContext, onLongPress, onSwipeReply: thread || inputBlocked ? undefined : startReply }),
    [previewContext, onLongPress, thread, inputBlocked, startReply],
  );
  const renderMessage = useCallback(
    (info: MessageRenderInfo<MsgData>) => (
      <>
        {!!unreadOne && info.message.id === String(unreadOne) && <NewMsgDivider colors={colors} styles={styles} />}
        <SelectFrame
          id={info.message.data.msg?.forwardable ? info.message.data.msg.id : undefined}
          selecting={selecting}
          colors={colors}
          handlers={selection.frame}
        >
          <MessageRow info={info} ctx={rowContext} />
        </SelectFrame>
      </>
    ),
    [rowContext, unreadOne, colors, styles, selecting, selection.frame],
  );
  const renderDay = useCallback((createdAt: number) => <DayLabel createdAt={createdAt} styles={styles} />, [styles]);
  // 列表参数都要稳定：输入时会话页每个按键都重渲染，参数一变列表就跟着整屏重渲染
  const loadingIndicator = useMemo(() => <LoadingSpinner colors={colors} styles={styles} />, [colors, styles]);
  const renderScrollToBottom = useCallback(
    (info: ScrollToBottomInfo) => <ScrollToBottom info={info} colors={colors} styles={styles} />,
    [colors, styles],
  );

  /** 点快捷消息：会议的新建、加入用原生会议弹窗，其余交给网页发出 */
  const pressQuick = useCallback((key: string) => {
    if (key === 'meeting-create' || key === 'meeting-join') {
      setSheet({ kind: 'meeting', join: key === 'meeting-join' ? 'byId' : undefined });
      return;
    }
    sendQuick(key).then((sent) => {
      if (sent) chatRef.current?.scrollToBottom();
    }).catch(failed);
  }, [sendQuick]);

  // 已读、回应名单里点人：关掉名单，打开与对方的单聊，点自己只关名单
  const onPressUser = useCallback((user: WebUser, _group: number, close: () => void) => {
    close();
    if (user.userid !== userId) openUser(user.userid).catch(failed);
  }, [userId, openUser]);

  const openInfo = () => router.push({ pathname: '/dialog-info', params: { dialogId } });
  const subtitle = isGroup && dialog.people > 0 ? t('群成员 ((*)人)', dialog.people) : (ai.modelLabel || dialog?.online?.text);
  const sortedSelection = useMemo(() => [...(selected ?? [])].sort((a, b) => a - b), [selected]);
  const selectedOnly = sortedSelection.length === 1 ? messages.find((m) => m.data.msg?.id === sortedSelection[0])?.data.msg : undefined;
  // 没全收藏就把没收藏的都收藏上，全收藏了再点才是取消
  const favoriteSelected = () => {
    Promise.all(sortedSelection.map((id) => favorited(id))).then((states) => {
      const allOn = states.every(Boolean);
      return Promise.all(sortedSelection.filter((_, index) => states[index] === allOn).map((id) => favorite(id)));
    }).then((results) => {
      showToast({ message: results[0].msg, type: 'success' });
      selection.exit();
    }).catch(failed);
  };

  const header = selected ? (
    <ChatHeader
      title={t('已选(*)条', selected.length)}
      right={<Pressable hitSlop={8} onPress={selection.exit}><Text style={[typography.body, { color: colors.text }]}>{t('取消')}</Text></Pressable>}
      colors={colors}
      styles={styles}
      onBack={selection.exit}
    />
  ) : thread ? (
    <ChatHeader title={t('回复消息')} connecting={dialog?.connecting} colors={colors} styles={styles} onBack={() => router.back()}>
      {!!error && !opened && <Text style={styles.loadError}>{t('加载失败')}</Text>}
    </ChatHeader>
  ) : (
    <ChatHeader
      title={dialog?.name ?? ''}
      onPressTitle={dialog ? openInfo : undefined}
      subtitle={subtitle}
      subtitleTail={!isGroup && ai.modelLabel && ai.mode ? { text: aiModeName(ai.mode), color: aiModeColor(ai.mode, colors) } : undefined}
      subtitleDot={!isGroup && !ai.modelLabel && dialog?.online?.online ? colors.primary : undefined}
      onPressSubtitle={isGroup ? undefined : ai.onPressModel}
      connecting={dialog?.connecting}
      right={ai.headerRight ?? (dialog && (
        <>
          {dialog.canCall && <IconButton icon={Phone} color={colors.text} size={22} onPress={callPeer} />}
          <HeaderAvatar dialog={dialog} onPress={openInfo} />
        </>
      ))}
      tags={dialog?.tags}
      backBadge={dialog?.otherUnread}
      colors={colors}
      styles={styles}
      onBack={() => router.back()}
    >
      {!!error && !opened && <Text style={styles.loadError}>{t('加载失败')}</Text>}
      {!!dialog && (
        <DialogBars
          dialog={dialog}
          users={users}
          colors={colors}
          filter={filter}
          onFilter={(type) => {
            void setFilter(type);
            chatRef.current?.scrollToBottom();
          }}
          onOpenLinked={() => dialogInfoApi.openLinked(dialogId).then(({ leave }) => leave && backToWeb()).catch(failed)}
          onPressTop={onQuote}
          onCancelTop={(id) => toggleTop(id).catch(failed)}
          onPressTodos={() => setSheet({ kind: 'todos' })}
        />
      )}
    </ChatHeader>
  );

  return (
    <View style={styles.root}>
      {/* 长按菜单模糊的就是它（Android 的模糊须指定目标） */}
      <BlurTargetView ref={blurTargetRef} style={styles.root}>
        <MyTodosContext.Provider value={myTodos}>
          <ChatView
            ref={chatRef}
            messages={messages}
            currentUserId={String(userId)}
            renderMessage={renderMessage}
            renderDay={renderDay}
            header={header}
            bottomColor={colors.surface}
            composer={(
              <View style={styles.composerArea}>
                {!!selected && (
                  <SelectionBar
                    count={selected.length}
                    canNewTask={selectedOnly?.type === 'text'}
                    colors={colors}
                    onForward={() => setSheet({ kind: 'forward', ids: sortedSelection, merge: false })}
                    onMerge={() => setSheet({ kind: 'forward', ids: sortedSelection, merge: true })}
                    onFavorite={favoriteSelected}
                    onNewTask={() => openNewTask(sortedSelection[0], selection.exit)}
                  />
                )}
                {/* 多选时只藏不卸，输入框里没发的内容还在 */}
                <View style={selected ? { display: 'none' } : undefined}>
                  {dialog?.inputBlock
                    ? <InputBlockBar text={dialog.inputBlock} colors={colors} styles={styles} />
                    : (
                      <>
                        {!thread && !quoting && !!dialog?.quicks.length && <QuickBar quicks={dialog.quicks} colors={colors} onPress={pressQuick} />}
                        {composer}
                      </>
                    )}
                </View>
              </View>
            )}
            scrollLock={selection.scrollLock}
            accessory={accessory}
            panels={{ emoji: emojiPanel, more: panel }}
            panelHeights={panelHeights}
            keyboardDragOffset={COMPOSER_ROW_HEIGHT}
            renderScrollToBottom={renderScrollToBottom}
            floating={mentionIds.length > 0 ? <MentionJump count={mentionIds.length} colors={colors} styles={styles} onPress={jumpToMention} /> : undefined}
            onVisibleChange={onVisibleChange}
            highlightColor={colors.rowHighlight}
            loadingIndicator={loadingIndicator}
            // 最新一页取回前还在加载；加载失败时导航栏下已有提示
            emptyContent={synced ? <Text style={styles.emptyText}>{t('暂无消息')}</Text> : error ? null : loadingIndicator}
            listHidden={listHidden}
            hasEarlier={hasEarlier || filtering}
            loadingEarlier={loadingEarlier || filtering}
            onLoadEarlier={loadEarlier}
            hasNewer={hasNewer}
            loadingNewer={loadingNewer}
            onLoadNewer={loadNewer}
            onJumpToLatest={jumpToLatest}
          />
        </MyTodosContext.Provider>
      </BlurTargetView>
      {ai.renderSheet({ getDraft, replyId, apply: replaceText })}
      {sheet?.kind === 'newTask' && <TaskQuickAdd colors={colors} onClose={closeSheet} />}
      {sheet?.kind === 'todos' && !!dialog && (
        <TodoSheet todos={dialog.todos} colors={colors} onDone={todoDone} onJump={onQuote} onClose={closeSheet} />
      )}
      {sheet?.kind === 'forward' && (
        <ForwardSheet
          title={t(sheet.merge ? '合并转发' : '转发')}
          confirmTitle={t('确认转发')}
          action={t('转发')}
          sourceOption={!sheet.merge}
          colors={colors}
          onSubmit={(options) => forward(sheet.ids, { merge: sheet.merge, ...options }).then((res) => {
            showToast({ message: res.msg, type: 'success' });
            selection.exit();
          })}
          onClose={closeSheet}
        />
      )}
      {sheet?.kind === 'text' && <TextReader text={sheet.text} colors={colors} onClose={closeSheet} />}
      {sheet?.kind === 'translate' && (
        <TranslateSheet
          loadLanguages={translateLanguages}
          colors={colors}
          onPick={(language) => translate(sheet.id, { language }).catch(failed)}
          onRetranslate={() => translate(sheet.id, { force: true }).catch(failed)}
          onHide={() => hideTranslation(sheet.id).catch(failed)}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'meeting' && (
        <MeetingSheet
          join={sheet.join}
          userId={userId}
          users={users}
          loadMembers={loadMembers}
          colors={colors}
          onStart={(start) => {
            if (!sheet.join) return meetingStart(start);
            if (sheet.join === 'byId') return meetingJoinById(start.meetingId, start.tracks);
            return meetingJoin(sheet.join.id, start.tracks);
          }}
          onClose={closeSheet}
        />
      )}
      {sheet?.kind === 'setTodo' && (
        <TodoSetSheet
          key={sheet.id}
          userId={userId}
          quick={todoQuick(sheet.id)}
          users={users}
          loadMembers={loadMembers}
          language={language}
          colors={colors}
          onSubmit={(setting) => setTodo(sheet.id, setting).then((res) => showToast({ message: res.msg, type: 'success' }), (error: unknown) => {
            failed(error);
            throw error;
          })}
          onClose={closeSheet}
        />
      )}
      {sheet?.kind === 'todo' && (
        <TodoDetailSheet
          key={sheet.id}
          counts={sheet.counts}
          userid={userId}
          load={() => todoList(sheet.id)}
          loadMembers={loadMembers}
          language={language}
          colors={colors}
          onDone={mineTodo && (() => todoDone(mineTodo.id))}
          onRemind={(userid, remind) => todoRemind(sheet.id, userid, remind).then((res) => {
            showToast({ message: res.msg, type: 'success' });
            return res.time;
          }, (error: unknown) => {
            failed(error);
            throw error;
          })}
          onMembers={(userids) => setTodo(sheet.id, { type: 'user', userids }).then((res) => showToast({ message: res.msg, type: 'success' }), (error: unknown) => {
            failed(error);
            throw error;
          })}
          onClose={closeSheet}
        />
      )}
      {sheet?.kind === 'read' && (
        <UserListSheet
          key={sheet.id}
          title={t('已读详情')}
          groups={[{ label: t('已读'), count: sheet.counts[0] }, { label: t('未读'), count: sheet.counts[1] }]}
          load={() => readList(sheet.id).then(({ read, unread }) => [read, unread])}
          colors={colors}
          onPressUser={onPressUser}
          onClose={closeSheet}
        />
      )}
      {sheet?.kind === 'reaction' && (
        <UserListSheet
          key={sheet.id}
          title={`${sheet.symbol} ${t('回应详情')}`}
          groups={[{ label: '', count: sheet.count }]}
          load={() => reactionUsers(sheet.id, sheet.symbol).then((list) => [list])}
          colors={colors}
          onPressUser={onPressUser}
          onClose={closeSheet}
        />
      )}
      {composerSheet}
      {menu && <MessageMenu request={menu} colors={colors} blurTarget={blurTargetRef} onClose={closeMenu} />}
    </View>
  );
}
