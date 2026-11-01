import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Captions, Copy, Flag, FlagOff, Languages, Pencil, Reply, Star, StarOff, Undo2 } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Text, View } from 'react-native';

import { ChatView, type ChatViewHandle, type MessageRenderInfo, type ScrollToBottomInfo } from '../../../packages/chat-ui/src';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { t, useTranslations } from '../../ui/i18n';
import { spacing, useColors } from '../../ui/tokens';
import { openMediaPreview } from '../media';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { ActionMenu, type MenuItem, type MenuRequest } from './ActionMenu';
import { COMPOSER_TEXTS, useDialogComposer } from './composer/DialogComposer';
import {
  ChatHeader, createChatStyles, DayLabel, EmojiPanel, LoadingLabel, PARTS_TEXTS, ScrollToBottom, type ViewRef,
} from './parts';
import { bubbleTones, createRowStyles, MessageRow, ROW_TEXTS, type RowContext } from './message/MessageRow';
import { galleryOf } from './message/gallery';
import type { RichHandlers } from './message/RichText';
import type { Block, WebMsg } from './message/types';
import { stopVoice, toggleVoice } from './message/voice';
import { useDialogSession, type MsgData } from './useDialogSession';

const TEXTS = [...PARTS_TEXTS, ...ROW_TEXTS, ...COMPOSER_TEXTS, '群成员 ((*)人)', '加载失败', '回复', '编辑', '复制', '复制成功', '打开失败', '操作失败', '定位失败',
  '转文字', '翻译', '隐藏翻译', '标注', '取消标注', '收藏', '取消收藏', '撤回', '确定撤回此信息吗？', '取消'] as const;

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
  return body.kind === 'record' ? body.text : '';
}

/** 群聊里对方消息左侧头像占的宽度（头像 32 + 间距 8） */
const LEADING_WIDTH = 40;

const rowStyles = createRowStyles();

/** 消息操作失败：网页给的原因直接提示 */
function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败') });
}

/**
 * 原生会话页
 */
export function DialogScreen({ dialogId }: { dialogId: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const styles = useMemo(() => createChatStyles(colors), [colors]);
  const session = useDialogSession(dialogId);
  const {
    opened, userId, dialog, users, error, messages, hasEarlier, loadingEarlier, loadEarlier, resend, discard, language, openFile,
    hasNewer, loadingNewer, loadNewer, jumpTo, jumpToLatest,
    emojis, react, voice2text, translate, hideTranslation, tag, favorited, favorite, withdraw,
  } = session;
  const chatRef = useRef<ChatViewHandle>(null);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  const isGroup = dialog?.type === 'group';
  const { composer, accessory, panel, insertText, startReply, startEdit } = useDialogComposer({
    session,
    group: isGroup,
    colors,
    styles,
    openMenu: setMenu,
    onSent: () => chatRef.current?.scrollToBottom(),
  });

  // 点开媒体时读最新的消息列表，回调本身保持稳定，不因新消息让所有行重画
  const latest = useRef({ messages, language });
  useLayoutEffect(() => {
    latest.current = { messages, language };
  });
  useEffect(() => stopVoice, []);

  const openGallery = useCallback((url: string) => {
    const msgs = latest.current.messages.flatMap((m) => (m.data.msg ? [m.data.msg] : []));
    const paths = galleryOf(msgs);
    openMediaPreview({ kind: 'pictures', paths, position: Math.max(0, paths.indexOf(url)), language: latest.current.language });
  }, []);

  const handlers = useMemo<RichHandlers>(() => ({
    onPressRun: (run) => {
      if (run.href) Linking.openURL(run.href).catch(() => {});
    },
    onPressImage: (block) => {
      if (block.url) openGallery(block.url);
    },
  }), [openGallery]);

  const onOpen = useCallback((msg: WebMsg) => {
    const { body } = msg;
    if (body.kind === 'image') openGallery(body.url);
    else if (body.kind === 'video') openMediaPreview({ kind: 'video', path: body.url, language: latest.current.language });
    else if (body.kind === 'file') openFile(msg.id).catch(() => showToast({ message: t('打开失败') }));
    else if (body.kind === 'record') toggleVoice(body.url);
  }, [openGallery, openFile]);

  const onResend = useCallback((localId: string) => {
    resend(localId).catch((err: Error) => showToast({ message: err.message || t('发送失败') }));
  }, [resend]);

  // 浮起的消息按原样重画，但不再响应长按
  const previewContext = useMemo<RowContext>(
    () => ({ colors, styles, rowStyles, tones: bubbleTones(colors), group: isGroup, users, handlers, onResend, onDiscard: discard }),
    [colors, styles, isGroup, users, handlers, onResend, discard],
  );

  const onReact = useCallback((msg: WebMsg, symbol: string) => {
    react(msg.id, symbol).catch(failed);
  }, [react]);

  const onLongPress = useCallback((info: MessageRenderInfo<MsgData>, row: ViewRef) => {
    const { msg } = info.message.data;
    if (!msg) return;
    const { body } = msg;
    const copyText = copyableText(msg);
    const translatable = copyText !== '' || (body.kind === 'record' && body.text !== '');
    const build = (isFavorited: boolean): MenuItem[][] => {
      const main: MenuItem[] = [{ key: 'reply', label: t('回复'), icon: Reply, onPress: () => startReply(msg) }];
      if (info.isOwn && msg.editable) main.push({ key: 'edit', label: t('编辑'), icon: Pencil, onPress: () => startEdit(msg) });
      if (copyText) {
        main.push({
          key: 'copy',
          label: t('复制'),
          icon: Copy,
          onPress: () => {
            Clipboard.setStringAsync(copyText).then(() => showToast({ message: t('复制成功') })).catch(() => {});
          },
        });
      }
      if (body.kind === 'record' && !body.text) {
        main.push({ key: 'voice2text', label: t('转文字'), icon: Captions, onPress: () => voice2text(msg.id).catch(failed) });
      }
      if (translatable) {
        main.push(msg.translation
          ? { key: 'translate', label: t('隐藏翻译'), icon: Languages, onPress: () => hideTranslation(msg.id).catch(failed) }
          : { key: 'translate', label: t('翻译'), icon: Languages, onPress: () => translate(msg.id).catch(failed) });
      }
      const mark: MenuItem[] = [
        { key: 'tag', label: t(msg.tag ? '取消标注' : '标注'), icon: msg.tag ? FlagOff : Flag, onPress: () => tag(msg.id).catch(failed) },
        {
          key: 'favorite',
          label: t(isFavorited ? '取消收藏' : '收藏'),
          icon: isFavorited ? StarOff : Star,
          onPress: () => favorite(msg.id).then((res) => showToast({ message: res.msg })).catch(failed),
        },
      ];
      const groups = [main, mark];
      if (info.isOwn) {
        groups.push([{
          key: 'withdraw',
          label: t('撤回'),
          icon: Undo2,
          danger: true,
          onPress: () => Alert.alert(t('确定撤回此信息吗？'), undefined, [
            { text: t('取消'), style: 'cancel' },
            { text: t('撤回'), style: 'destructive', onPress: () => withdraw(msg.id).catch(failed) },
          ]),
        }]);
      }
      return groups;
    };
    row.measureInWindow((x, y, width, height) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const request: MenuRequest = {
        anchor: { x, y, width, height },
        align: info.isOwn ? 'right' : 'left',
        inset: spacing.page + (isGroup && !info.isOwn ? LEADING_WIDTH : 0),
        groups: build(false),
        preview: <MessageRow info={info} ctx={previewContext} />,
        reactions: {
          emojis,
          mine: msg.reactions.filter((reaction) => reaction.mine).map((reaction) => reaction.symbol),
          onPick: (symbol) => onReact(msg, symbol),
        },
      };
      setMenu(request);
      // 收藏状态要查询：先按未收藏显示，查到已收藏且菜单还开着时换成取消收藏
      favorited(msg.id).then((isFavorited) => {
        if (isFavorited) setMenu((current) => (current === request ? { ...request, groups: build(true) } : current));
      }).catch(() => {});
    });
  }, [isGroup, previewContext, emojis, startReply, startEdit, voice2text, translate, hideTranslation, tag, favorited, favorite, withdraw, onReact]);

  const onQuote = useCallback((id: number) => {
    jumpTo(id).then((found) => {
      if (found) chatRef.current?.scrollToMessage(String(id));
      else showToast({ message: t('定位失败') });
    }).catch(failed);
  }, [jumpTo]);

  const rowContext = useMemo<RowContext>(
    () => ({ ...previewContext, onLongPress, onOpen, onReact, onQuote }),
    [previewContext, onLongPress, onOpen, onReact, onQuote],
  );
  const renderMessage = useCallback(
    (info: MessageRenderInfo<MsgData>) => <MessageRow info={info} ctx={rowContext} />,
    [rowContext],
  );
  const renderDay = useCallback((createdAt: number) => <DayLabel createdAt={createdAt} styles={styles} />, [styles]);
  const renderScrollToBottom = useCallback(
    (info: ScrollToBottomInfo) => <ScrollToBottom info={info} colors={colors} styles={styles} />,
    [colors, styles],
  );

  const subtitle = isGroup && dialog.people > 0 ? t('群成员 ((*)人)', dialog.people) : undefined;
  const header = (
    <ChatHeader title={dialog?.name ?? ''} subtitle={subtitle} colors={colors} styles={styles} onBack={() => router.back()}>
      {!!error && !opened && <Text style={styles.loadError}>{t('加载失败')}</Text>}
    </ChatHeader>
  );

  return (
    <View style={styles.root}>
      <ChatView
        ref={chatRef}
        messages={messages}
        currentUserId={String(userId)}
        renderMessage={renderMessage}
        renderDay={renderDay}
        header={header}
        composer={composer}
        accessory={accessory}
        panels={{ emoji: <EmojiPanel styles={styles} onPick={insertText} />, more: panel }}
        renderScrollToBottom={renderScrollToBottom}
        highlightColor={colors.rowHighlight}
        loadingIndicator={<LoadingLabel styles={styles} />}
        hasEarlier={hasEarlier}
        loadingEarlier={loadingEarlier}
        onLoadEarlier={loadEarlier}
        hasNewer={hasNewer}
        loadingNewer={loadingNewer}
        onLoadNewer={loadNewer}
        onJumpToLatest={jumpToLatest}
      />
      {menu && <ActionMenu request={menu} colors={colors} onClose={closeMenu} />}
    </View>
  );
}
