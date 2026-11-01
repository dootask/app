import { Image } from 'expo-image';
import { BellOff, Check, Code, Keyboard, Pencil, Plus, Reply, Type, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, type TextInputSelectionChangeEvent } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { useChat } from '../../../../packages/chat-ui/src';
import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { Avatar, userAvatarColor } from '../../../ui/Avatar';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { avatarColors, radius, spacing, typography, type Colors } from '../../../ui/tokens';
import type { MenuRequest } from '../ActionMenu';
import { formatBytes } from '../message/MessageBody';
import type { ReplyInfo, WebMember, WebMsg } from '../message/types';
import { Composer, IconButton, type ChatStyles, type ViewRef } from '../parts';
import type { LocalFile } from '../upload';
import type { DialogSession, SendOptions } from '../useDialogSession';
import {
  applyTextChange, composeSegments, EMPTY_COMPOSE, insertMention, mentionQuery, sameCompose, type ComposeValue,
} from './compose';
import { MORE_TEXTS, MorePanel, type MoreSource } from './MorePanel';
import { CameraDenied, pickDocuments, pickFromLibrary, takeWithCamera } from './pickFiles';
import { useVoiceInput, VOICE_TEXTS } from './useVoiceInput';

export const COMPOSER_TEXTS = [
  ...MORE_TEXTS, ...VOICE_TEXTS, '回复 (*)', '编辑消息', '所有人', '无声发送', 'MD 格式发送', '普通格式发送', '该消息不支持编辑', 'AI 助手',
  '发送失败', '未开启相机权限', '文件 (*) 太大，不能超过：(*)',
] as const;

type Mode =
  | { kind: 'reply'; reply: ReplyInfo }
  | { kind: 'edit'; id: number; md: boolean; text: string; stash: ComposeValue; original: ComposeValue };

interface Selection {
  start: number;
  end: number;
}

const PICKER_ROW = 52;
const PICKER_MAX_ROWS = 4.5;

/** 回复条里显示的原消息摘要 */
export function replyInfo(msg: WebMsg): ReplyInfo {
  const thumb = msg.body.kind === 'image' ? msg.body.src : undefined;
  return { id: msg.id, userid: msg.userid, name: msg.senderName ?? '', text: msg.text, thumb };
}

const PICKERS: Record<MoreSource, () => Promise<LocalFile[]>> = { library: pickFromLibrary, camera: takeWithCamera, file: pickDocuments };

/**
 * 会话页输入栏：内容（文字 + @成员）、草稿、@ 候选、回复与编辑、长按发送键的发送方式菜单、加号面板（发送图片视频文件）、按住说话
 * composer 放进 ChatView 的输入栏，accessory 放进紧贴输入栏上方的浮层，panel 为加号面板
 */
export function useDialogComposer({ session, group, colors, styles, openMenu, onSent }: {
  session: DialogSession;
  group: boolean;
  colors: Colors;
  styles: ChatStyles;
  openMenu: (request: MenuRequest) => void;
  onSent: () => void;
}) {
  const { draft, saveDraft, send, sendRecord, convertRecord, sendFiles, uploadLimit, edit, editContent, loadMembers, userId, users } = session;
  const [value, setValue] = useState<ComposeValue>(EMPTY_COMPOSE);
  const [cursor, setCursor] = useState(0);
  // 程序改动文字后要放置的光标；输入框回报一次选区后交还给用户
  const [selection, setSelection] = useState<Selection | undefined>();
  const [mode, setMode] = useState<Mode | null>(null);
  const [focusToken, setFocusToken] = useState(0);
  const [members, setMembers] = useState<WebMember[] | null>(null);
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
    const text = value.text.slice(0, cursor) + piece + value.text.slice(cursor);
    const result = applyTextChange(value, text);
    update(result.value, cursor + piece.length, true);
  }, [value, cursor, update]);

  // @ 候选：群聊里输入 @ 时出现，成员第一次用到时才取
  const query = group ? mentionQuery(value, cursor) : null;
  const wantMembers = !!query && !members;
  useEffect(() => {
    if (!wantMembers) return;
    loadMembers().then(setMembers).catch(() => {});
  }, [wantMembers, loadMembers]);

  const candidates = useMemo(() => {
    if (!query || !members) return [];
    const keyword = query.query.toLowerCase();
    const others = members.filter((m) => m.userid !== userId);
    const list = others.filter((m) => !keyword || m.nickname.toLowerCase().includes(keyword) || m.key.toLowerCase().includes(keyword));
    const everyone = t('所有人');
    if (others.length > 1 && (!keyword || everyone.toLowerCase().includes(keyword))) {
      return [{ userid: 0, nickname: everyone, userimg: '', bot: false, online: true, key: '' }, ...list];
    }
    return list;
  }, [query, members, userId]);

  const pickMention = useCallback((member: WebMember) => {
    if (!query) return;
    const result = insertMention(value, query.start, cursor, { char: '@', id: member.userid, name: member.nickname });
    update(result.value, result.cursor, true);
  }, [query, value, cursor, update]);

  const startReply = useCallback((msg: WebMsg) => {
    setMode((current) => (current?.kind === 'edit' ? current : { kind: 'reply', reply: replyInfo(msg) }));
    setFocusToken((n) => n + 1);
  }, []);

  const startEdit = useCallback((msg: WebMsg) => {
    editContent(msg.id).then(({ md, ...content }) => {
      setMode((current) => ({
        kind: 'edit', id: msg.id, md, text: msg.text, original: content,
        // 已在编辑别的消息时，留着最初的草稿
        stash: current?.kind === 'edit' ? current.stash : value,
      }));
      setValue(content);
      setCursor(content.text.length);
      setSelection({ start: content.text.length, end: content.text.length });
      setFocusToken((n) => n + 1);
    }).catch((error: Error) => showToast({ message: error.message || t('该消息不支持编辑') }));
  }, [editContent, value]);

  const cancelMode = useCallback(() => {
    if (mode?.kind === 'edit') {
      setValue(mode.stash);
      setCursor(mode.stash.text.length);
      setSelection({ start: mode.stash.text.length, end: mode.stash.text.length });
    }
    setMode(null);
  }, [mode]);

  const submit = useCallback((options: Omit<SendOptions, 'reply'> = {}) => {
    const content = { ...value, text: value.text.trim() };
    if (!content.text) return;
    if (mode?.kind === 'edit') {
      cancelMode();
      if (sameCompose(content, mode.original)) return;
      edit(mode.id, content, { format: mode.md ? 'md' : undefined, ...options })
        .catch((error: Error) => showToast({ message: error.message }));
      return;
    }
    send(content, { ...options, reply: mode?.reply });
    setMode(null);
    update(EMPTY_COMPOSE, 0, false);
    onSent();
  }, [value, mode, cancelMode, edit, send, update, onSent]);

  // 选好文件后发送：带上正在回复的消息，超过大小上限的提示后跳过
  const sendPicked = useCallback(async (source: MoreSource) => {
    try {
      const files = await PICKERS[source]();
      if (files.length === 0) return;
      const limit = await uploadLimit();
      const big = files.find((file) => file.size > limit);
      if (big) showToast({ message: t('文件 (*) 太大，不能超过：(*)', big.name, formatBytes(limit)) });
      const accepted = files.filter((file) => file.size <= limit);
      if (accepted.length === 0) return;
      const reply = mode?.kind === 'reply' ? mode.reply : undefined;
      if (reply) setMode(null);
      onSent();
      await sendFiles(accepted, { reply });
    } catch (error) {
      showToast({ message: error instanceof CameraDenied ? t('未开启相机权限') : (error as Error).message || t('发送失败') });
    }
  }, [uploadLimit, sendFiles, mode, onSent]);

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
  if (mode) {
    const title = mode.kind === 'edit'
      ? t('编辑消息')
      : t('回复 (*)', mode.reply.userid === -1 ? mode.reply.name || t('AI 助手') : users[mode.reply.userid]?.nickname ?? '');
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
      onLongPressSend={mode?.kind === 'edit' ? undefined : openSendMenu}
      colors={colors}
      styles={styles}
    />
  );

  const accessory = voice.hud ?? (query && candidates.length > 0
    ? <MentionPicker members={candidates} colors={colors} onPick={pickMention} />
    : null);

  const panel = <MorePanel colors={colors} styles={styles} onPick={(source) => void sendPicked(source)} />;

  return { composer, accessory, panel, insertText, startReply, startEdit };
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

/** @ 候选：紧贴输入栏上方的浮动列表 */
function MentionPicker({ members, colors, onPick }: { members: WebMember[]; colors: Colors; onPick: (member: WebMember) => void }) {
  return (
    <Animated.View
      entering={FadeIn.duration(120)}
      exiting={FadeOut.duration(100)}
      style={[pickerStyles.card, { backgroundColor: colors.surface, maxHeight: PICKER_ROW * PICKER_MAX_ROWS }]}
    >
      <FlatList
        data={members}
        keyExtractor={(m) => String(m.userid)}
        keyboardShouldPersistTaps="always"
        renderItem={({ item }) => (
          <Pressable
            onPress={() => onPick(item)}
            style={({ pressed: down }) => [pickerStyles.row, down && { backgroundColor: colors.fillPressed }]}
          >
            <Avatar
              key={item.userimg}
              uri={item.userimg || undefined}
              name={item.nickname}
              color={item.userid === 0 ? avatarColors.group.department : userAvatarColor(item.userid)}
              size={32}
            />
            <Text style={[typography.callout, pickerStyles.name, { color: colors.text }]} numberOfLines={1}>{item.nickname}</Text>
          </Pressable>
        )}
      />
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

const pickerStyles = StyleSheet.create({
  card: {
    marginHorizontal: spacing.sm, marginBottom: spacing.sm, borderRadius: radius.card, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 2 }, elevation: 6,
  },
  row: { height: PICKER_ROW, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  name: { flex: 1 },
});
