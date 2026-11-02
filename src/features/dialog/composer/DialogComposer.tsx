import { Image } from 'expo-image';
import { BellOff, Check, Code, Keyboard, Pencil, Plus, Reply, Type, X } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Keyboard as SystemKeyboard, Pressable, StyleSheet, Text, View, type EmitterSubscription, type TextInputSelectionChangeEvent } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { useChat } from '../../../../packages/chat-ui/src';
import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { radius, spacing, typography, type Colors } from '../../../ui/tokens';
import type { MenuRequest } from '../ActionMenu';
import { formatBytes } from '../message/MessageBody';
import type { ReplyInfo, WebMentionItem, WebMsg } from '../message/types';
import { Composer, IconButton, type ChatStyles, type ViewRef } from '../parts';
import type { LocalFile } from '../upload';
import type { DialogSession, SendOptions } from '../useDialogSession';
import {
  applyTextChange, composeSegments, dropLoneMention, EMPTY_COMPOSE, insertMention, mentionQuery, sameCompose, type ComposeValue, type MentionChar,
} from './compose';
import { FULL_EDITOR_TEXTS, FullEditor } from './FullEditor';
import { EMOJI_TEXTS, EmojiPanel, QuickEmoticons, StickerSearchSheet, useQuickEmoticons } from './EmojiPanel';
import type { Emoticon } from './emojiData';
import { MENTION_TEXTS, MentionPicker, useMentionSections } from './MentionPicker';
import { MORE_TEXTS, MorePanel, type MoreExtra } from './MorePanel';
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

interface Selection {
  start: number;
  end: number;
}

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
export function useDialogComposer({ session, group, colors, styles, openMenu, onSent, onCompose, extras, onCall, onMeeting, peerId, enterSend }: {
  session: DialogSession;
  group: boolean;
  colors: Colors;
  styles: ChatStyles;
  openMenu: (request: MenuRequest) => void;
  onSent: () => void;
  /** 加号面板的 AI 生成 */
  onCompose?: () => void;
  /** 加号面板里按会话类型才有的入口 */
  extras: MoreExtra[];
  onCall: () => void;
  onMeeting: () => void;
  /** 单聊对方，发匿名消息用 */
  peerId: number;
  /** 键盘回车发送，否则换行 */
  enterSend: boolean;
}) {
  const { draft, saveDraft, send, sendEmoticon, voteCreate, wordChainList, wordChainSend, sendRecord, convertRecord, sendFiles, uploadLimit, edit, editContent, withdrawnContent, loadMembers, mentionSource, userId, users } = session;
  const [value, setValue] = useState<ComposeValue>(EMPTY_COMPOSE);
  const [cursor, setCursor] = useState(0);
  // 程序改动文字后要放置的光标；输入框回报一次选区后交还给用户
  const [selection, setSelection] = useState<Selection | undefined>();
  const [mode, setMode] = useState<Mode | null>(null);
  // 输入栏的内容是 AI 生成的 Markdown：按 Markdown 发送，清空后恢复
  const [md, setMd] = useState(false);
  const [focusToken, setFocusToken] = useState(0);
  const [stickerSearch, setStickerSearch] = useState(false);
  const [cardSheet, setCardSheet] = useState<'vote' | 'wordChain' | 'anon' | null>(null);
  /** 正在参与的接龙消息 */
  const [chainMsg, setChainMsg] = useState<WebMsg | null>(null);
  /** 待确认发送的图片、视频 */
  const [preview, setPreview] = useState<{ files: LocalFile[]; original: boolean } | null>(null);
  /** 全屏编辑；append 为进入时追加的文字（富文本内容时插入表情、语音转文字等） */
  const [editor, setEditor] = useState<{ append?: string } | null>(null);
  // 全屏编辑器写的带格式内容：输入栏只读预览，改动都回到全屏编辑
  const rich = !!value.html;
  const sendRef = useRef<ViewRef>(null);

  // 打开时填入网页的草稿（只填一次，用户已经输入了就不覆盖）
  const draftApplied = useRef(false);
  useEffect(() => {
    if (!draft || draftApplied.current) return;
    draftApplied.current = true;
    setValue((current) => (current.text ? current : draft));
    setCursor(draft.text.length);
  }, [draft]);

  const update = useCallback((next: ComposeValue, nextCursor: number, place: boolean) => {
    setValue(next);
    setCursor(nextCursor);
    if (!next.text || next.html) setMd(false);
    if (place) setSelection({ start: nextCursor, end: nextCursor });
    // 编辑消息时的内容不是草稿
    if (!mode || mode.kind === 'reply') saveDraft(next);
  }, [mode, saveDraft]);

  const onChangeText = useCallback((text: string) => {
    const result = applyTextChange(value, text);
    // 整个删掉了 mention 时文字与输入框里的不同，要把光标放回去
    update(result.value, result.cursor, result.value.text !== text);
  }, [value, update]);

  const onSelectionChange = useCallback((event: TextInputSelectionChangeEvent) => {
    setCursor(event.nativeEvent.selection.end);
    setSelection(undefined);
  }, []);

  const insertText = useCallback((piece: string) => {
    if (value.html) {
      setEditor({ append: piece });
      return;
    }
    const text = value.text.slice(0, cursor) + piece + value.text.slice(cursor);
    const result = applyTextChange(value, text);
    update(result.value, cursor + piece.length, true);
  }, [value, cursor, update]);

  /** 表情面板的退格：删掉光标前一个字符（emoji 整个删，mention 整个删） */
  const backspace = useCallback(() => {
    const before = value.text.slice(0, cursor);
    const last = before.match(LAST_CHAR)?.[0];
    if (!last) return;
    const result = applyTextChange(value, before.slice(0, -last.length) + value.text.slice(cursor));
    update(result.value, result.cursor, true);
  }, [value, cursor, update]);

  const query = rich ? null : mentionQuery(value, cursor, group ? GROUP_MENTION_CHARS : MENTION_CHARS);
  const sections = useMentionSections({ query, userId, loadMembers, mentionSource });

  const pickMention = useCallback((char: MentionChar, item: WebMentionItem) => {
    if (!query) return;
    const result = insertMention(value, query.start, cursor, { char, id: item.id, name: item.name });
    update(result.value, result.cursor, true);
  }, [query, value, cursor, update]);

  // 回复、编辑入口在每行消息上，回调保持稳定，不因打字让所有行重画
  const latest = useRef({ value, cursor, mode, group, userId, users, update });
  useLayoutEffect(() => {
    latest.current = { value, cursor, mode, group, userId, users, update };
  });

  const startReply = useCallback((msg: WebMsg) => {
    const { mode: current, group: inGroup, userId: me, users: known, update: apply, value: content, cursor: at } = latest.current;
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
  }, []);

  const startEdit = useCallback((msg: WebMsg) => {
    editContent(msg.id).then(({ md, ...content }) => {
      setMode((current) => ({
        kind: 'edit', id: msg.id, md, text: msg.text, original: content,
        // 已在编辑别的消息时，留着最初的草稿
        stash: current?.kind === 'edit' ? current.stash : latest.current.value,
      }));
      setValue(content);
      setCursor(content.text.length);
      setSelection({ start: content.text.length, end: content.text.length });
      setFocusToken((n) => n + 1);
    }).catch((error: Error) => showToast({ message: error.message || t('该消息不支持编辑') }));
  }, [editContent]);

  /** 撤回的消息重新编辑：原文替换输入栏的内容，与网页一样不再带着回复或编辑 */
  const reEdit = useCallback((id: number) => {
    withdrawnContent(id).then(({ md: markdown, ...content }) => {
      setMode(null);
      setValue(content);
      setMd(markdown);
      setCursor(content.text.length);
      setSelection({ start: content.text.length, end: content.text.length });
      saveDraft(content);
      setFocusToken((n) => n + 1);
    }).catch((error: Error) => showToast({ message: error.message }));
  }, [withdrawnContent, saveDraft]);

  const cancelMode = useCallback(() => {
    if (mode?.kind === 'edit') {
      setValue(mode.stash);
      setCursor(mode.stash.text.length);
      setSelection({ start: mode.stash.text.length, end: mode.stash.text.length });
    } else if (mode && !value.html) {
      const rest = dropLoneMention(value, mode.reply.userid);
      if (rest !== value) update(rest, 0, true);
    }
    setMode(null);
  }, [mode, value, update]);

  const submitContent = useCallback((value: ComposeValue, options: Omit<SendOptions, 'reply'> = {}) => {
    const content = { ...value, text: value.text.trim() };
    if (!content.text) return;
    // 同步取走：回车可能连着触发两次提交，第二次不能再发一遍
    latest.current.value = EMPTY_COMPOSE;
    if (mode?.kind === 'edit') {
      cancelMode();
      if (sameCompose(content, mode.original)) return;
      edit(mode.id, content, { format: mode.md ? 'md' : undefined, ...options })
        .catch((error: Error) => showToast({ message: error.message }));
      return;
    }
    send(content, { ...(md ? { format: 'md' as const } : {}), ...options, reply: mode?.reply });
    setMode(null);
    update(EMPTY_COMPOSE, 0, false);
    onSent();
  }, [md, mode, cancelMode, edit, send, update, onSent]);

  const submit = useCallback((options: Omit<SendOptions, 'reply'> = {}) => submitContent(latest.current.value, options), [submitContent]);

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
    setMd(true);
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
      if (big) showToast({ message: t('文件 (*) 太大，不能超过：(*)', big.name, formatBytes(limit)) });
      const accepted = files.filter((file) => file.size <= limit);
      if (accepted.length === 0) return;
      const reply = mode?.kind === 'reply' ? mode.reply : undefined;
      if (reply) setMode(null);
      onSent();
      await sendFiles(accepted, { reply }).finally(() => {
        if (caption) send({ text: caption, mentions: [] });
      });
    } catch (error) {
      showToast({ message: (error as Error).message || t('发送失败') });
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
      showToast({ message: error instanceof CameraDenied ? t('未开启相机权限') : (error as Error).message || t('发送失败') });
    }
  }, [sendPicked]);

  const voice = useVoiceInput({
    colors,
    convert: convertRecord,
    onRecorded: (record) => {
      const reply = mode?.kind === 'reply' ? mode.reply : undefined;
      if (reply) setMode(null);
      sendRecord(record, { reply });
      onSent();
    },
    onConverted: (text) => {
      insertText(text);
      setFocusToken((n) => n + 1);
    },
  });

  const openSendMenu = useCallback(() => {
    sendRef.current?.measureInWindow((x, y, width, height) => {
      openMenu({
        anchor: { x, y, width, height },
        align: 'right',
        inset: spacing.sm,
        groups: [[
          { key: 'silence', label: t('无声发送'), icon: BellOff, onPress: () => submit({ silence: true }) },
          { key: 'md', label: t('MD 格式发送'), icon: Code, onPress: () => submit({ format: 'md' }) },
          { key: 'text', label: t('普通格式发送'), icon: Type, onPress: () => submit({ format: 'text' }) },
        ]],
      });
    });
  }, [openMenu, submit]);

  const segments = composeSegments(value);
  const inputContent = value.mentions.length > 0
    ? segments.map((segment, index) => (
      <Text key={index} style={segment.mention ? { color: colors.link } : undefined}>{segment.text}</Text>
    ))
    : undefined;

  let top: ReactNode = null;
  let modeTitle = '';
  if (mode) {
    const title = mode.kind === 'edit'
      ? t('编辑消息')
      : t('回复 (*)', mode.reply.userid === -1 ? mode.reply.name || t('AI 助手') : users[mode.reply.userid]?.nickname ?? '');
    modeTitle = title;
    top = (
      <ModeBar
        icon={mode.kind === 'edit' ? Pencil : Reply}
        title={title}
        text={mode.kind === 'edit' ? mode.text : mode.reply.text}
        thumb={mode.kind === 'reply' ? mode.reply.thumb : undefined}
        colors={colors}
        onClose={cancelMode}
      />
    );
  }

  const composer = (
    <Composer
      text={value.text}
      onChangeText={onChangeText}
      onSelectionChange={onSelectionChange}
      selection={selection}
      onSend={() => submit()}
      trailing={mode?.kind === 'edit' ? undefined : <>{voice.button}<MoreButton colors={colors} /></>}
      top={<>{top}<FocusInput token={focusToken} /></>}
      inputContent={inputContent}
      sendIcon={mode?.kind === 'edit' ? Check : undefined}
      sendRef={sendRef}
      onLongPressSend={mode?.kind === 'edit' || rich ? undefined : openSendMenu}
      enterSend={enterSend}
      rich={rich}
      onExpand={() => setEditor({})}
      colors={colors}
      styles={styles}
    />
  );

  const quickEmoticons = useQuickEmoticons(mode?.kind === 'edit' || rich || value.mentions.length > 0 ? '' : value.text);
  let accessory = voice.hud;
  if (!accessory && query && sections.length > 0) {
    accessory = <MentionPicker sections={sections} char={query.char} colors={colors} onPick={pickMention} />;
  } else if (!accessory && !query && quickEmoticons.length > 0) {
    accessory = <QuickEmoticons items={quickEmoticons} colors={colors} onPick={(item) => pickEmoticon(item, true)} />;
  }

  const closeWordChain = useCallback(() => {
    setCardSheet(null);
    setChainMsg(null);
  }, []);

  const emojiPanel = <EmojiPanel colors={colors} onInsert={insertText} onDelete={backspace} onSend={(item) => pickEmoticon(item, false)} onSearch={() => setStickerSearch(true)} />;
  const sheet = (
    <>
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
          value={value}
          append={editor.append}
          chars={group ? GROUP_MENTION_CHARS : MENTION_CHARS}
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

  const panel = (
    <MorePanel
      colors={colors}
      styles={styles}
      extras={extras}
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
  );

  return {
    composer, accessory, panel, emojiPanel, sheet, openWordChain: setChainMsg, startReply, startEdit, reEdit, replaceText, fillText,
    /** 输入栏的文字与正在回复的消息（AI 生成参考） */
    draftText: value.text,
    replyId: mode?.kind === 'reply' ? mode.reply.id : undefined,
    /** 正在回复或编辑 */
    quoting: !!mode,
  };
}

/** 输入框为空时尾部的加号：开关加号面板 */
function MoreButton({ colors }: { colors: Colors }) {
  const { activePanel, togglePanel } = useChat();
  return <IconButton icon={activePanel === 'more' ? Keyboard : Plus} color={colors.text2} onPress={() => togglePanel('more')} />;
}

/** token 变化时让输入框获得焦点（进入回复、编辑时） */
function FocusInput({ token }: { token: number }) {
  const { focusInput } = useChat();
  useEffect(() => {
    if (token > 0) focusInput();
  }, [token, focusInput]);
  return null;
}

/** 输入栏上方的回复、编辑条 */
function ModeBar({ icon, title, text, thumb, colors, onClose }: {
  icon: typeof Reply; title: string; text: string; thumb?: string; colors: Colors; onClose: () => void;
}) {
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={barStyles.bar}>
      <Icon icon={icon} color={colors.primaryText} size={20} />
      <View style={[barStyles.text, { borderLeftColor: colors.primary }]}>
        <Text style={[typography.footnote, barStyles.title, { color: colors.primaryText }]} numberOfLines={1}>{title}</Text>
        <Text style={[typography.footnote, { color: colors.text2 }]} numberOfLines={1}>{text}</Text>
      </View>
      {!!thumb && <Image source={thumb} style={barStyles.thumb} contentFit="cover" recyclingKey={thumb} />}
      <Pressable onPress={onClose} hitSlop={spacing.sm} style={barStyles.close}>
        {({ pressed: down }) => <Icon icon={X} color={down ? colors.text4 : colors.text3} size={20} />}
      </Pressable>
    </Animated.View>
  );
}

const barStyles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg, paddingRight: spacing.md, paddingTop: spacing.sm },
  text: { flex: 1, borderLeftWidth: 2, paddingLeft: spacing.sm },
  title: { fontWeight: '600' },
  thumb: { width: 36, height: 36, borderRadius: radius.bubbleTight },
  close: { padding: spacing.xs },
});
