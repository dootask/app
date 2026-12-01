import { Image } from 'expo-image';
import { BellOff, Check, CirclePlus, CircleX, Code, Keyboard, Mic, Pencil, Reply, Type, X } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Keyboard as SystemKeyboard, Pressable, StyleSheet, Text, View, type EmitterSubscription, type TextInputSelectionChangeEvent } from 'react-native';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import * as Haptics from 'expo-haptics';
import { useChat } from '../../../../packages/chat-ui/src';
import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { showActionSheet } from '../../../ui/ActionSheet';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../../ui/tokens';
import { formatBytes } from '../message/MessageBody';
import { bubbleTones } from '../message/MessageRow';
import { RichBlocks } from '../message/RichText';
import type { Block, ReplyInfo, WebMember, WebMentionItem, WebMentionSection, WebMsg } from '../message/types';
import { Composer, IconButton, type ChatStyles } from '../parts';
import { shellRequest } from '../../shared-webview/shellRpc';
import { useComposeState, useComposeStore, type ComposeStore } from './composeStore';
import type { LocalFile } from '../upload';
import type { DialogSession, SendOptions } from '../useDialogSession';
import {
  applyTextChange, composeSegments, dropLoneMention, EMPTY_COMPOSE, insertMention, mentionQuery, sameCompose, type ComposeValue, type MentionChar, type PickerChar,
} from './compose';
import { FULL_EDITOR_TEXTS, FullEditor } from './FullEditor';
import { EMOJI_TEXTS, EmojiPanel, QuickEmoticons, StickerSearchSheet, useQuickEmoticons } from './EmojiPanel';
import type { Emoticon } from './emojiData';
import { BOT_COMMAND_MAX_TEXT, MENTION_TEXTS, MentionPicker, slashReplacement, slashSections, useMentionSections } from './MentionPicker';
import { MORE_TEXTS, MorePanel, morePanelHeight, type MoreExtra } from './MorePanel';
import { VOTE_SHEET_TEXTS, VoteSheet } from './VoteSheet';
import { WORD_CHAIN_TEXTS, WordChainSheet } from './WordChainSheet';
import { ANON_TEXTS, AnonSheet } from '../info/AnonSheet';
import { CameraDenied, pickDocuments, pickFromLibrary, takeWithCamera } from './pickFiles';
import { compressPhoto } from './recentPhotos';
import { SEND_PREVIEW_TEXTS, SendPreview } from './SendPreview';
import { useVoiceInput, VOICE_TEXTS } from './useVoiceInput';

export const COMPOSER_TEXTS = [
  ...MORE_TEXTS, ...VOTE_SHEET_TEXTS, ...WORD_CHAIN_TEXTS, ...ANON_TEXTS, ...SEND_PREVIEW_TEXTS, ...VOICE_TEXTS, ...EMOJI_TEXTS, ...MENTION_TEXTS, ...FULL_EDITOR_TEXTS, '回复 (*)', '编辑消息', '无声发送', 'MD 格式发送', '普通格式发送', '该消息不支持编辑', 'AI 助手',
  '发送失败', '未开启相机权限', '文件 (*) 太大，不能超过：(*)',
] as const;

type Mode =
  | { kind: 'reply'; reply: ReplyInfo }
  | { kind: 'edit'; id: number; md: boolean; text: string; stash: ComposeValue; original: ComposeValue };

/** 光标前一个字符：国旗、带修饰的 emoji 算一个 */
const LAST_CHAR = /(?:[\u{1F1E6}-\u{1F1FF}]{2}|\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}]|\u200D\p{Extended_Pictographic})*|[\s\S])$/u;
const MENTION_CHARS: readonly MentionChar[] = ['#', '~', '%'];
const GROUP_MENTION_CHARS: readonly MentionChar[] = ['@', ...MENTION_CHARS];

/** 回复条里显示的原消息摘要 */
export function replyInfo(msg: WebMsg): ReplyInfo {
  const thumb = msg.body.kind === 'image' ? msg.body.src : undefined;
  return { id: msg.id, userid: msg.userid, name: msg.senderName ?? '', text: msg.text, thumb };
}

const PICKERS: Record<'library' | 'camera' | 'file', () => Promise<LocalFile[]>> = { library: pickFromLibrary, camera: takeWithCamera, file: pickDocuments };

/**
 * 会话页输入栏：内容（文字 + @成员）、草稿、@ 候选、回复与编辑、长按发送键的发送方式菜单、加号面板（发送图片视频文件）、按住说话
 * composer 放进 ChatView 的输入栏，accessory 放进紧贴输入栏上方的浮层，panel 为加号面板
 */
export function useDialogComposer({ session, group, aiBot = false, colors, styles, onSent, onCompose, onLocate, extras, onCall, onMeeting, peerId, enterSend, botCommands }: {
  session: DialogSession;
  group: boolean;
  /** AI 机器人单聊（与网页一致：不推荐最近照片） */
  aiBot?: boolean;
  colors: Colors;
  styles: ChatStyles;
  onSent: () => void;
  /** 加号面板的 AI 生成 */
  onCompose?: () => void;
  /** 点回复、编辑条：定位到原消息 */
  onLocate: (id: number) => void;
  /** 加号面板里按会话类型才有的入口 */
  extras: MoreExtra[];
  onCall: () => void;
  onMeeting: () => void;
  /** 单聊对方，发匿名消息用 */
  peerId: number;
  /** 键盘回车发送，否则换行 */
  enterSend: boolean;
  /** / 菜单里的机器人命令：机器人管理员会话为 manager，自己的机器人为 own */
  botCommands: 'manager' | 'own' | null;
}) {
  const { draft, saveDraft, send, sendEmoticon, voteCreate, wordChainList, wordChainSend, sendRecord, convertRecord, translateLanguages, sendFiles, uploadLimit, edit, editContent, withdrawnContent, loadMembers, mentionSource, userId, users } = session;
  // 输入内容（文字、光标）不放页面状态，见 composeStore
  const store = useComposeStore();
  const [mode, setMode] = useState<Mode | null>(null);
  // 输入栏的内容是 AI 生成的 Markdown：按 Markdown 发送，清空后恢复
  const md = useRef(false);
  const [focusToken, setFocusToken] = useState(0);
  // 进入语音模式时的 focusToken：任何要聚焦输入框的操作（切回键盘、回复、编辑、转文字）都会让它失效，自然退出语音模式
  const [voiceAt, setVoiceAt] = useState<number | null>(null);
  const voiceMode = voiceAt === focusToken && mode?.kind !== 'edit';
  const [stickerSearch, setStickerSearch] = useState(false);
  const [cardSheet, setCardSheet] = useState<'vote' | 'wordChain' | 'anon' | null>(null);
  /** 正在参与的接龙消息 */
  const [chainMsg, setChainMsg] = useState<WebMsg | null>(null);
  /** 待确认发送的图片、视频 */
  const [preview, setPreview] = useState<{ files: LocalFile[]; original: boolean } | null>(null);
  /** 全屏编辑：value 为进入时的内容，append 为进入时追加的文字（富文本内容时插入表情、语音转文字等） */
  const [editor, setEditor] = useState<{ value: ComposeValue; append?: string } | null>(null);
  const openEditor = useCallback((append?: string) => setEditor({ value: store.get().value, append }), [store]);

  // 打开时填入网页的草稿（只填一次，用户已经输入了就不覆盖）
  const draftApplied = useRef(false);
  useEffect(() => {
    if (!draft || draftApplied.current) return;
    draftApplied.current = true;
    if (!store.get().value.text) store.set({ value: draft, cursor: draft.text.length });
  }, [draft, store]);

  // place：把输入框的光标放到 nextCursor（程序改了文字时）
  const update = useCallback((next: ComposeValue, nextCursor: number, place: boolean) => {
    const { selection } = store.get();
    store.set({ value: next, cursor: nextCursor, selection: place ? { start: nextCursor, end: nextCursor } : selection });
    if (!next.text || next.html) md.current = false;
    // 编辑消息时的内容不是草稿
    if (!mode || mode.kind === 'reply') saveDraft(next);
  }, [store, mode, saveDraft]);

  const onChangeText = useCallback((text: string) => {
    const result = applyTextChange(store.get().value, text);
    // 整个删掉了 mention 时文字与输入框里的不同，要把光标放回去
    update(result.value, result.cursor, result.value.text !== text);
  }, [store, update]);

  const onSelectionChange = useCallback((event: TextInputSelectionChangeEvent) => {
    store.set({ value: store.get().value, cursor: event.nativeEvent.selection.end });
  }, [store]);

  const insertText = useCallback((piece: string) => {
    const { value, cursor } = store.get();
    if (value.html) {
      openEditor(piece);
      return;
    }
    const text = value.text.slice(0, cursor) + piece + value.text.slice(cursor);
    const result = applyTextChange(value, text);
    update(result.value, cursor + piece.length, true);
  }, [store, update, openEditor]);

  /** 表情面板的退格：删掉光标前一个字符（emoji 整个删，mention 整个删） */
  const backspace = useCallback(() => {
    const { value, cursor } = store.get();
    const before = value.text.slice(0, cursor);
    const last = before.match(LAST_CHAR)?.[0];
    if (!last) return;
    const result = applyTextChange(value, before.slice(0, -last.length) + value.text.slice(cursor));
    update(result.value, result.cursor, true);
  }, [store, update]);

  /** 选了候选：start 为候选符号的位置，到光标为止是查询文字 */
  const pickMention = useCallback((start: number, char: PickerChar, item: WebMentionItem) => {
    const { value, cursor } = store.get();
    if (char !== '/') {
      const result = insertMention(value, start, cursor, { char, id: item.id, name: item.name });
      update(result.value, result.cursor, true);
      return;
    }
    const piece = slashReplacement(item);
    const result = applyTextChange(value, value.text.slice(0, start) + piece + value.text.slice(cursor));
    update(result.value, start + piece.length, true);
  }, [store, update]);

  // 回复、编辑入口在每行消息上，回调保持稳定，不因打字让所有行重画
  const latest = useRef({ mode, group, userId, users, update });
  useLayoutEffect(() => {
    latest.current = { mode, group, userId, users, update };
  });

  const startReply = useCallback((msg: WebMsg) => {
    const { mode: current, group: inGroup, userId: me, users: known, update: apply } = latest.current;
    const { value: content, cursor: at } = store.get();
    if (current?.kind !== 'edit') {
      setMode({ kind: 'reply', reply: replyInfo(msg) });
      // 带格式的内容不自动 @（预览里改不了，要去全屏编辑）
      if (content.html) return;
      // 换了回复对象时，上一个自动 @ 不再留着
      const base = current ? dropLoneMention(content, current.reply.userid) : content;
      const name = known[msg.userid]?.nickname ?? msg.senderName;
      const mentioned = base.mentions.some((item) => item.char === '@' && item.id === msg.userid);
      // 群聊回复时自动 @ 原发送者（AI 助手、自己除外）
      if (inGroup && msg.userid > 0 && msg.userid !== me && name && !mentioned) {
        const place = base === content ? at : 0;
        const result = insertMention(base, place, place, { char: '@', id: msg.userid, name });
        apply(result.value, result.cursor, true);
      } else if (base !== content) {
        apply(base, 0, true);
      }
    }
    setFocusToken((n) => n + 1);
  }, [store]);

  const startEdit = useCallback((msg: WebMsg) => {
    editContent(msg.id).then(({ md, ...content }) => {
      // 编辑前的草稿要在换成消息内容之前取（setMode 的更新函数晚于下面的 store.set 执行）；已在编辑别的消息时，留着最初的草稿
      const { mode: current } = latest.current;
      const stash = current?.kind === 'edit' ? current.stash : store.get().value;
      setMode({ kind: 'edit', id: msg.id, md, text: msg.text, original: content, stash });
      store.set({ value: content, cursor: content.text.length, selection: { start: content.text.length, end: content.text.length } });
      setFocusToken((n) => n + 1);
    }).catch((error: Error) => showToast({ message: error.message || t('该消息不支持编辑'), type: 'error' }));
  }, [editContent, store]);

  /** 撤回的消息重新编辑：原文替换输入栏的内容，与网页一样不再带着回复或编辑 */
  const reEdit = useCallback((id: number) => {
    withdrawnContent(id).then(({ md: markdown, ...content }) => {
      setMode(null);
      store.set({ value: content, cursor: content.text.length, selection: { start: content.text.length, end: content.text.length } });
      md.current = markdown;
      saveDraft(content);
      setFocusToken((n) => n + 1);
    }).catch((error: Error) => showToast({ message: error.message, type: 'error' }));
  }, [withdrawnContent, saveDraft, store]);

  const cancelMode = useCallback(() => {
    const { value } = store.get();
    if (mode?.kind === 'edit') {
      const { stash } = mode;
      store.set({ value: stash, cursor: stash.text.length, selection: { start: stash.text.length, end: stash.text.length } });
    } else if (mode && !value.html) {
      const rest = dropLoneMention(value, mode.reply.userid);
      if (rest !== value) update(rest, 0, true);
    }
    setMode(null);
  }, [mode, store, update]);

  // 回车可能连着触发两次提交（第二次时页面还没重画，拿到的还是同一个编辑状态）：同一次编辑只提交一次
  const submittedEdit = useRef<Mode | null>(null);
  const submitContent = useCallback((value: ComposeValue, options: Omit<SendOptions, 'reply'> = {}) => {
    const content = { ...value, text: value.text.trim() };
    if (!content.text) return;
    if (mode?.kind === 'edit') {
      if (submittedEdit.current === mode) return;
      submittedEdit.current = mode;
      cancelMode();
      if (sameCompose(content, mode.original)) return;
      edit(mode.id, content, { format: mode.md ? 'md' : undefined, ...options })
        .catch((error: Error) => showToast({ message: error.message, type: 'error' }));
      return;
    }
    // 同步清空：连着的第二次提交拿到的是空内容
    const format = md.current ? 'md' as const : undefined;
    update(EMPTY_COMPOSE, 0, false);
    send(content, { ...(format ? { format } : {}), ...options, reply: mode?.reply });
    setMode(null);
    onSent();
  }, [mode, cancelMode, edit, send, update, onSent]);

  const submit = useCallback((options: Omit<SendOptions, 'reply'> = {}) => submitContent(store.get().value, options), [store, submitContent]);

  const refocus = useRef<EmitterSubscription | null>(null);
  useEffect(() => () => refocus.current?.remove(), []);

  /**
   * 全屏编辑收起：没有格式的回到输入框继续编辑，有格式的留作预览
   * 编辑页是单独的窗口（Modal），它还在时聚焦输入框无效，关闭时键盘随之收起，所以等这次收起后再聚焦；在编辑页里已收起键盘的不再弹出
   */
  const closeEditor = useCallback((next: ComposeValue) => {
    setEditor(null);
    update(next, next.text.length, !next.html);
    if (next.html || !SystemKeyboard.isVisible()) return;
    refocus.current = SystemKeyboard.addListener('keyboardDidHide', () => {
      refocus.current?.remove();
      refocus.current = null;
      setFocusToken((n) => n + 1);
    });
  }, [update]);

  /** 表情包直接发出，带上正在回复的消息；快捷表情发出后输入的文字（表情名）不再需要 */
  const pickEmoticon = useCallback((item: Emoticon, clear: boolean) => {
    const reply = mode?.kind === 'reply' ? mode.reply : undefined;
    sendEmoticon(item, { reply });
    if (reply) cancelMode();
    if (clear) update(EMPTY_COMPOSE, 0, false);
    onSent();
  }, [mode, cancelMode, sendEmoticon, update, onSent]);

  /** AI 生成的消息替换输入栏的内容 */
  const replaceText = useCallback((text: string) => {
    update({ text, mentions: [] }, text.length, true);
    md.current = true;
    setFocusToken((n) => n + 1);
  }, [update]);

  /** 点消息里的快捷命令（机器人帮助里的命令等）：`set` 替换输入栏内容，`insert` 插到光标处 */
  const fillText = useCallback((text: string, how: 'set' | 'insert') => {
    if (how === 'set') update({ text, mentions: [] }, text.length, true);
    else insertText(text);
    setFocusToken((n) => n + 1);
  }, [update, insertText]);

  // 发送文件：带上正在回复的消息，超过大小上限的提示后跳过；说明在文件之后单独发一条
  const sendPicked = useCallback(async (files: LocalFile[], caption = '') => {
    try {
      const limit = await uploadLimit();
      const big = files.find((file) => file.size > limit);
      if (big) showToast({ message: t('文件 (*) 太大，不能超过：(*)', big.name, formatBytes(limit)), type: 'error' });
      const accepted = files.filter((file) => file.size <= limit);
      if (accepted.length === 0) return;
      const reply = mode?.kind === 'reply' ? mode.reply : undefined;
      if (reply) setMode(null);
      onSent();
      await sendFiles(accepted, { reply }).finally(() => {
        if (caption) send({ text: caption, mentions: [] });
      });
    } catch (error) {
      showToast({ message: (error as Error).message || t('发送失败'), type: 'error' });
    }
  }, [uploadLimit, sendFiles, send, mode, onSent]);

  const sendPhotos = useCallback(async (files: LocalFile[], original: boolean, caption = '') => {
    const ready = original ? files : await Promise.all(files.map((file) => compressPhoto(file).catch(() => file)));
    await sendPicked(ready, caption);
  }, [sendPicked]);

  // 相册、拍摄选完先进预览，文件直接发
  const pick = useCallback(async (source: 'library' | 'camera' | 'file') => {
    try {
      const files = await PICKERS[source]();
      if (files.length === 0) return;
      if (source === 'file') await sendPicked(files);
      else setPreview({ files, original: false });
    } catch (error) {
      showToast({ message: error instanceof CameraDenied ? t('未开启相机权限') : (error as Error).message || t('发送失败'), type: 'error' });
    }
  }, [sendPicked]);

  /** 上次转文字填进输入框的位置与文字，after 为填完后的整段文字（翻译时据此替换） */
  const converted = useRef<{ start: number; text: string; after: string } | null>(null);
  const voice = useVoiceInput({
    colors,
    convert: convertRecord,
    onRecorded: (record) => {
      const reply = mode?.kind === 'reply' ? mode.reply : undefined;
      if (reply) setMode(null);
      sendRecord(record, { reply });
      onSent();
    },
    onConverted: (text, replace) => {
      const { value, cursor } = store.get();
      const last = converted.current;
      if (replace) {
        if (!last || value.text !== last.after) return false;
        const next = value.text.slice(0, last.start) + text + value.text.slice(last.start + last.text.length);
        const result = applyTextChange(value, next);
        converted.current = { start: last.start, text, after: result.value.text };
        update(result.value, last.start + text.length, true);
        return true;
      }
      setFocusToken((n) => n + 1);
      if (value.html) {
        converted.current = null;
        insertText(text);
        return false;
      }
      const result = applyTextChange(value, value.text.slice(0, cursor) + text + value.text.slice(cursor));
      converted.current = { start: cursor, text, after: result.value.text };
      update(result.value, cursor + text.length, true);
      return true;
    },
    loadLanguages: translateLanguages,
  });

  // 转文字填进去的内容被改动（含发送后清空）就收起翻译卡片
  const { dismissConverted } = voice;
  useEffect(() => store.subscribe(() => {
    const last = converted.current;
    if (last && store.get().value.text !== last.after) {
      converted.current = null;
      dismissConverted();
    }
  }), [store, dismissConverted]);

  // 长按发送键：轻震一下，弹出发送方式
  const openSendMenu = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    showActionSheet({
      groups: [[
        { key: 'silence', label: t('无声发送'), icon: BellOff, onPress: () => submit({ silence: true }) },
        { key: 'md', label: t('MD 格式发送'), icon: Code, onPress: () => submit({ format: 'md' }) },
        { key: 'text', label: t('普通格式发送'), icon: Type, onPress: () => submit({ format: 'text' }) },
      ]],
    });
  }, [submit]);

  const modeTitle = !mode ? '' : mode.kind === 'edit'
    ? t('编辑消息')
    : t('回复 (*)', mode.reply.userid === -1 ? mode.reply.name || t('AI 助手') : users[mode.reply.userid]?.nickname ?? '');
  // 只随模式变：收起动画期间留着的是同一个条，输入时不跟着重建
  const modeBar = useMemo(() => mode && (
    <ModeBar
      icon={mode.kind === 'edit' ? Pencil : Reply}
      title={modeTitle}
      text={mode.kind === 'edit' ? mode.text : mode.reply.text}
      thumb={mode.kind === 'reply' ? mode.reply.thumb : undefined}
      colors={colors}
      onPress={() => onLocate(mode.kind === 'edit' ? mode.id : mode.reply.id)}
      onClose={cancelMode}
    />
  ), [mode, modeTitle, colors, cancelMode, onLocate]);

  const composer = (
    <ComposerInput
      store={store}
      onChangeText={onChangeText}
      onSelectionChange={onSelectionChange}
      onSend={submit}
      leading={mode?.kind === 'edit' ? undefined : (
        <VoiceToggle on={voiceMode} colors={colors} onEnter={() => setVoiceAt(focusToken)} onExit={() => setFocusToken((n) => n + 1)} />
      )}
      trailing={mode?.kind === 'edit' ? undefined : <MoreButton voiceMode={voiceMode} colors={colors} />}
      voiceBar={voiceMode ? voice.bar : undefined}
      onLeaveVoice={() => setVoiceAt(null)}
      top={<><Collapse>{modeBar}</Collapse><FocusInput token={focusToken} store={store} /></>}
      editing={mode?.kind === 'edit'}
      onSendMenu={openSendMenu}
      enterSend={enterSend}
      onExpand={openEditor}
      colors={colors}
      styles={styles}
    />
  );

  const accessory = voice.hud ?? (
    <ComposerAccessory
      store={store}
      chars={group ? GROUP_MENTION_CHARS : MENTION_CHARS}
      botCommands={botCommands}
      quickEmoticons={mode?.kind !== 'edit'}
      userId={userId}
      loadMembers={loadMembers}
      mentionSource={mentionSource}
      colors={colors}
      onPickMention={pickMention}
      onPickEmoticon={(item) => pickEmoticon(item, true)}
    />
  );

  const closeWordChain = useCallback(() => {
    setCardSheet(null);
    setChainMsg(null);
  }, []);

  // 两个面板收起时也挂着，元素缓存住：会话页因新消息、换筛选重画时不必跟着重画
  const emojiPanel = useMemo(
    () => <EmojiPanel colors={colors} onInsert={insertText} onDelete={backspace} onSend={(item) => pickEmoticon(item, false)} onSearch={() => setStickerSearch(true)} />,
    [colors, insertText, backspace, pickEmoticon],
  );
  const sheet = (
    <>
      {voice.sheet}
      {stickerSearch && <StickerSearchSheet colors={colors} onPick={(item) => pickEmoticon(item, false)} onClose={() => setStickerSearch(false)} />}
      {cardSheet === 'vote' && (
        <VoteSheet
          colors={colors}
          onSend={(vote) => voteCreate(vote).then(onSent)}
          onClose={() => setCardSheet(null)}
        />
      )}
      {cardSheet === 'anon' && <AnonSheet userid={peerId} colors={colors} onClose={() => setCardSheet(null)} />}
      {(cardSheet === 'wordChain' || chainMsg) && (
        <WordChainSheet
          msgId={chainMsg?.id}
          userId={userId}
          creatorName={users[chainMsg?.body.kind === 'wordChain' ? chainMsg.body.creatorId : userId]?.nickname ?? ''}
          colors={colors}
          load={wordChainList}
          onSend={(id, text, list) => wordChainSend(id, text, list).then(onSent)}
          onClose={closeWordChain}
        />
      )}
      {editor && (
        <FullEditor
          value={editor.value}
          append={editor.append}
          chars={group ? GROUP_MENTION_CHARS : MENTION_CHARS}
          botCommands={botCommands}
          title={modeTitle}
          edit={mode?.kind === 'edit'}
          colors={colors}
          userId={userId}
          loadMembers={loadMembers}
          mentionSource={mentionSource}
          onClose={closeEditor}
          onSend={(next) => {
            setEditor(null);
            submitContent(next);
          }}
        />
      )}
      {preview && (
        <SendPreview
          files={preview.files}
          original={preview.original}
          onClose={() => setPreview(null)}
          onSend={(files, original, caption) => {
            setPreview(null);
            void sendPhotos(files, original, caption);
          }}
        />
      )}
    </>
  );

  const showPhotos = !aiBot;
  const panel = useMemo(() => (
    <MorePanel
      colors={colors}
      styles={styles}
      extras={extras}
      showPhotos={showPhotos}
      onPick={(source) => {
        switch (source) {
          case 'ai': onCompose?.(); break;
          case 'call': onCall(); break;
          case 'meeting': onMeeting(); break;
          case 'vote':
          case 'wordChain':
          case 'anon': setCardSheet(source); break;
          case 'library':
          case 'camera':
          case 'file': void pick(source); break;
        }
      }}
      onPreviewPhotos={(files, original) => setPreview({ files, original })}
      onSendPhotos={(files, original) => void sendPhotos(files, original)}
    />
  ), [colors, styles, extras, showPhotos, onCompose, onCall, onMeeting, pick, sendPhotos]);

  const panelHeights = useMemo(() => ({ more: morePanelHeight(extras.length, showPhotos) }), [extras.length, showPhotos]);

  return {
    composer, accessory, panel, emojiPanel, panelHeights, sheet, openWordChain: setChainMsg, openCard: setCardSheet, startReply, startEdit, reEdit, replaceText, fillText,
    /** 输入栏的文字与正在回复的消息（AI 生成参考） */
    getDraft: () => store.get().value.text,
    replyId: mode?.kind === 'reply' ? mode.reply.id : undefined,
    /** 正在回复或编辑 */
    quoting: !!mode,
  };
}

/** 输入栏：订阅输入内容，按键只重画这里 */
function ComposerInput({ store, editing, onSend, onSendMenu, onExpand, ...props }: {
  store: ComposeStore;
  editing: boolean;
  onChangeText: (text: string) => void;
  onSelectionChange: (event: TextInputSelectionChangeEvent) => void;
  onSend: () => void;
  onSendMenu: () => void;
  onExpand: () => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  voiceBar?: ReactNode;
  onLeaveVoice: () => void;
  top: ReactNode;
  enterSend: boolean;
  colors: Colors;
  styles: ChatStyles;
}) {
  const { value, selection } = useComposeState(store);
  // 全屏编辑器写的带格式内容：输入栏只读预览，改动都回到全屏编辑
  const rich = !!value.html;
  const blocks = useRichBlocks(value.html);
  const tone = useMemo(() => bubbleTones(props.colors).peer, [props.colors]);
  // 块结构还没从网页回来时先显示纯文字
  const richPreview = !rich ? undefined : blocks
    ? <RichBlocks blocks={blocks} tone={tone} compact />
    : <Text style={props.styles.inputText}>{value.text}</Text>;
  // 提及片段标成 link：原生模块 modules/mention-input 据此在退格删到提及时整段删除
  const inputContent = value.mentions.length > 0
    ? composeSegments(value).map((segment, index) => (segment.mention
      ? <Text key={index} role="link" style={{ color: props.colors.link }}>{segment.text}</Text>
      : <Text key={index}>{segment.text}</Text>))
    : undefined;
  return (
    <Composer
      {...props}
      text={value.text}
      selection={selection}
      inputContent={inputContent}
      onSend={() => onSend()}
      sendIcon={editing ? Check : undefined}
      onLongPressSend={editing || rich ? undefined : onSendMenu}
      richPreview={richPreview}
      onExpand={() => onExpand()}
    />
  );
}

/** 带格式草稿的块结构：由网页按消息气泡同一套规则解析，html 变了重新取 */
function useRichBlocks(html?: string) {
  const [result, setResult] = useState<{ html: string; blocks: Block[] } | null>(null);
  useEffect(() => {
    if (!html) return;
    let live = true;
    shellRequest<Block[]>('dialog.richPreview', { html }).then((blocks) => {
      if (live) setResult({ html, blocks });
    }).catch(() => {});
    return () => { live = false; };
  }, [html]);
  return html && result?.html === html ? result.blocks : null;
}

/** 输入栏上方的浮层：@ 等候选、/ 菜单，或按输入文字匹配的快捷表情 */
function ComposerAccessory({ store, chars, botCommands, quickEmoticons, userId, loadMembers, mentionSource, colors, onPickMention, onPickEmoticon }: {
  store: ComposeStore;
  chars: readonly MentionChar[];
  botCommands: 'manager' | 'own' | null;
  /** 是否按输入文字匹配快捷表情（编辑消息时不要） */
  quickEmoticons: boolean;
  userId: number;
  loadMembers: () => Promise<WebMember[]>;
  mentionSource: (char: string, query: string, exclude: number[]) => Promise<WebMentionSection[]>;
  colors: Colors;
  onPickMention: (start: number, char: PickerChar, item: WebMentionItem) => void;
  onPickEmoticon: (item: Emoticon) => void;
}) {
  const { value, cursor } = useComposeState(store);
  const rich = !!value.html;
  const query = rich ? null : mentionQuery(value, cursor, [...chars, '/']);
  const mention = query && query.char !== '/' ? { char: query.char, query: query.query } : null;
  const remote = useMentionSections({ query: mention, userId, loadMembers, mentionSource });
  const emoticons = useQuickEmoticons(!quickEmoticons || rich || value.mentions.length > 0 ? '' : value.text);
  const quick = useQuickShown(value.text, cursor, emoticons.length > 0);
  if (query) {
    const slash = query.char === '/';
    const atStart = slash && !value.text.slice(0, query.start).trim() && value.text.length <= BOT_COMMAND_MAX_TEXT;
    const sections = slash
      ? slashSections({ keyword: query.query, chars, botCommands: atStart ? botCommands : null })
      : remote.sections;
    const loading = !slash && remote.loading;
    if (sections.length === 0 && !loading) return null;
    return <MentionPicker sections={sections} loading={loading} char={query.char} colors={colors} onPick={(char, item) => onPickMention(query.start, char, item)} />;
  }
  if (!quick.shown) return null;
  return <QuickEmoticons items={emoticons} colors={colors} onPick={onPickEmoticon} onDrag={quick.touch} fadeOut={quick.fadeOut} />;
}

/** 快捷表情多久没有交互（打字、移动光标、拖动表情）就收起 */
const QUICK_IDLE = 4000;
/** 闲置收起时慢慢淡出（收起键盘时跟着键盘快速消失） */
const QUICK_IDLE_FADE = 800;

/**
 * 快捷表情能不能显示：只在键盘弹着时显示，收起键盘（含切到面板）或闲置 QUICK_IDLE 后收起；
 * 收起时记下当时的文字，文字没变就不再出现（重新弹出键盘也不），改了文字才重新匹配
 */
function useQuickShown(text: string, cursor: number, matched: boolean) {
  const { keyboardShown } = useChat();
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  if (!keyboardShown && hiddenFor !== text) setHiddenFor(text);
  const shown = matched && keyboardShown && hiddenFor !== text;
  const [touched, setTouched] = useState(0);
  const touch = useCallback(() => setTouched((n) => n + 1), []);
  // 闲置到时的文字：先按它换上慢的淡出提交一次，下一帧再撤（撤掉时用的是最后一次渲染的淡出时长）
  const [idleFor, setIdleFor] = useState<string | null>(null);
  // 显示时开始计时，打字、移动光标、拖动都重新计
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setIdleFor(text), QUICK_IDLE);
    return () => clearTimeout(timer);
  }, [shown, text, cursor, touched]);
  useEffect(() => {
    if (idleFor === null) return;
    const frame = requestAnimationFrame(() => {
      setHiddenFor(idleFor);
      setIdleFor(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [idleFor]);
  return { shown, touch, fadeOut: idleFor === text ? QUICK_IDLE_FADE : undefined };
}

/** 输入框为空时尾部的加号：开关加号面板；语音模式下再点只收起，不弹键盘 */
function MoreButton({ voiceMode, colors }: { voiceMode: boolean; colors: Colors }) {
  const { activePanel, togglePanel, closePanel } = useChat();
  const open = activePanel === 'more';
  if (voiceMode) return <IconButton compact icon={open ? CircleX : CirclePlus} color={colors.text2} onPress={() => (open ? closePanel() : togglePanel('more'))} />;
  return <IconButton compact icon={open ? Keyboard : CirclePlus} color={colors.text2} onPress={() => togglePanel('more')} />;
}

/** 麦克风 / 键盘：切换语音模式。进入时收起键盘或面板 */
function VoiceToggle({ on, colors, onEnter, onExit }: { on: boolean; colors: Colors; onEnter: () => void; onExit: () => void }) {
  const { dismiss } = useChat();
  if (on) return <IconButton compact icon={Keyboard} color={colors.text2} onPress={onExit} />;
  return (
    <IconButton
      compact
      icon={Mic}
      color={colors.text2}
      onPress={() => {
        dismiss();
        onEnter();
      }}
    />
  );
}

/** token 变化时让输入框获得焦点（进入回复、编辑时）；带格式的内容只能全屏编辑，不弹键盘，已弹着的收起 */
function FocusInput({ token, store }: { token: number; store: ComposeStore }) {
  const { focusInput, dismiss } = useChat();
  useEffect(() => {
    if (token === 0) return;
    if (store.get().value.html) dismiss();
    else focusInput();
    // 只在 token 变化时执行，dismiss 随面板状态变化不应重新触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, focusInput, store]);
  return null;
}

const COLLAPSE_TIMING = { duration: 200, easing: Easing.out(Easing.cubic) };

/**
 * 输入栏上方的条：出现时高度从 0 长到实际高度、取消时缩回 0（UI 线程，随高度淡入淡出），
 * 输入栏与上面的列表跟着逐帧变高变矮。收起期间留着收起前的内容，缩完再撤掉
 */
function Collapse({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(children);
  if (children && children !== shown) setShown(children);
  const open = !!children;
  const [contentHeight, setContentHeight] = useState(0);
  const height = useSharedValue(0);

  useEffect(() => {
    if (!open) {
      height.set(withTiming(0, COLLAPSE_TIMING, (done) => {
        if (done) runOnJS(setShown)(null);
      }));
    } else if (contentHeight > 0) {
      height.set(withTiming(contentHeight, COLLAPSE_TIMING));
    }
  }, [open, contentHeight, height]);

  const style = useAnimatedStyle(() => ({
    height: height.value,
    opacity: contentHeight > 0 ? Math.min(1, height.value / contentHeight) : 0,
  }));

  if (!shown) return null;
  return (
    <Animated.View style={[barStyles.collapse, style]}>
      <View style={barStyles.collapseContent} onLayout={(event) => setContentHeight(event.nativeEvent.layout.height)}>
        {shown}
      </View>
    </Animated.View>
  );
}

/** 输入栏上方的回复、编辑条：点内容定位到原消息 */
function ModeBar({ icon, title, text, thumb, colors, onPress, onClose }: {
  icon: typeof Reply; title: string; text: string; thumb?: string; colors: Colors; onPress: () => void; onClose: () => void;
}) {
  return (
    <View style={barStyles.bar}>
      <Pressable onPress={onPress} style={({ pressed: down }) => [barStyles.main, down && barStyles.pressed]}>
        <Icon icon={icon} color={colors.primaryText} size={20} />
        <View style={[barStyles.text, { borderLeftColor: colors.primary }]}>
          <Text style={[typography.footnote, barStyles.title, { color: colors.primaryText }]} numberOfLines={1}>{title}</Text>
          <Text style={[typography.footnote, { color: colors.text2 }]} numberOfLines={1}>{text}</Text>
        </View>
        {!!thumb && <Image source={thumb} style={barStyles.thumb} contentFit="cover" recyclingKey={thumb} />}
      </Pressable>
      <Pressable onPress={onClose} hitSlop={spacing.sm} style={barStyles.close}>
        {({ pressed: down }) => <Icon icon={X} color={down ? colors.text4 : colors.text3} size={20} />}
      </Pressable>
    </View>
  );
}

const barStyles = StyleSheet.create({
  collapse: { overflow: 'hidden' },
  collapseContent: { position: 'absolute', left: 0, right: 0, top: 0 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg, paddingRight: spacing.md, paddingTop: spacing.sm },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  pressed: { opacity: pressed.iconOpacity },
  text: { flex: 1, borderLeftWidth: 2, paddingLeft: spacing.sm },
  title: { fontWeight: '600' },
  thumb: { width: 36, height: 36, borderRadius: radius.bubbleTight },
  close: { padding: spacing.xs },
});
