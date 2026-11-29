import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import type { LucideIcon } from 'lucide-react-native';
import {
  Calendar, ChartNoAxesColumn, Check, CircleAlert, Clipboard as ClipboardIcon, Clock, ClockFading, Copy, FileText, Flag, Folder, Link, List,
  MessageCirclePlus, MessageSquare, Pencil, Plus, RotateCw, Search, Send, Sparkles, SquareCheckBig, SquarePen, ThumbsDown, ThumbsUp,
  User,
} from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showActionSheet } from '../../ui/ActionSheet';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { showInputSheet } from '../../ui/InputSheet';
import { PageHeader } from '../../ui/PageHeader';
import { type Colors, pressed, radius, size, spacing, typography, useColors } from '../../ui/tokens';
import { AI_TEXTS, AiBodyView, type AiActions } from '../dialog/ai/AiBody';
import { RICH_TEXTS, type RichHandlers } from '../dialog/message/RichText';
import { imageUrls } from '../dialog/message/gallery';
import { iconDot } from '../dialog/parts';
import type { AiBody } from '../dialog/message/types';
import { useRunPress } from '../dialog/message/useRunPress';
import { openMediaPreview } from '../media';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { descriptionTone } from '../task/TaskDescription';
import { taskApi } from '../task/api';
import { STATUS_MENU_TEXTS, toastError as failed, useTaskStatusMenu } from '../task/useTaskStatusMenu';
import { AiComposer, COMPOSER_TEXTS, QuestionImages, useAttachments, type AiModels } from './AiComposer';
import type { AiMode } from './ModelModeSheet';
import { ASSISTANT_HISTORY_TEXTS, AssistantHistorySheet } from './AssistantHistorySheet';
import { assistantApi, type AssistantContext, type AssistantTarget, type AssistantTurn, type AssistantUpdate, type Feedback } from './assistantApi';

const TEXTS = [
  ...AI_TEXTS, ...RICH_TEXTS, ...COMPOSER_TEXTS, ...ASSISTANT_HISTORY_TEXTS, ...STATUS_MENU_TEXTS,
  'AI 助手', '历史会话', '新会话', '欢迎使用 AI 助手', '有什么可以帮你的？', '移除', '编辑问题', '复制', '复制成功',
  '有帮助', '没帮助', '哪里没帮助？（可选）', '提交', '跳过', '感谢反馈', '重新生成', '重试', '创建成功',
  '部分任务创建失败，失败原因见各条提示', '任务创建失败，失败原因见各条提示',
] as const;

/** 网页欢迎页建议的图标名 → 图标 */
const PROMPT_ICONS: Record<string, LucideIcon> = {
  task: SquareCheckBig, list: List, search: Search, calendar: Calendar, document: FileText, plus: Plus, message: MessageSquare,
  chart: ChartNoAxesColumn, alert: CircleAlert, folder: Folder, edit: SquarePen, user: User, send: Send, clock: Clock, check: Check,
  flag: Flag, clipboard: ClipboardIcon, link: Link,
};

let sessionSeq = 0;

interface Opened {
  /** 网页的语言（图片预览用） */
  language: string;
  context: AssistantContext | null;
  prompts: { text: string; icon: string }[];
}

function copyText(text: string) {
  Clipboard.setStringAsync(text).then(() => showToast({ message: t('复制成功'), type: 'success' })).catch(() => {});
}

/** 回复正文里的图片原图（点开预览用） */
function bodyImages(body: AiBody): string[] {
  return body.blocks.flatMap((block) => (block.t === 'text' ? imageUrls(block.blocks) : []));
}

/**
 * AI 助手（整页，同网页全局 AI 助手的对话，方案见 docs/ai-assistant/plan.md）：状态都在网页的 useAiAgent，这里渲染与发起操作
 * - 对话就是和 AI 助手私聊里的分段：打开即进入 2 小时内的当前分段，带 sessionId 时打开那个历史分段；从会话页、任务页的浮动按钮打开时带当前会话 / 任务，从二级网页页面打开时带它的地址
 * - 右上角历史、新会话；没有消息时是欢迎页，点建议只填入输入框（不弹键盘）
 * - 倒序列表（新的在下），往上翻加载更早的；回复同会话里的 AI 回复（过程、确认、计划、卡片、正文）
 * - 回复下方模型、时间、复制、有帮助 / 没帮助、最后一轮重新生成；长按问题复制，最后一轮可编辑后重新生成
 * - 输入框上方是模型与打开时所在页面的标签（发送时附带，可移除）
 */
export function AssistantScreen({ sessionId, dialogId, taskId, url, appWindow }: AssistantTarget) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [session] = useState(() => `assistant-${Date.now()}-${++sessionSeq}`);
  const api = useMemo(() => assistantApi(session), [session]);

  const [opened, setOpened] = useState<Opened | null>(null);
  const [keys, setKeys] = useState<string[]>([]);
  const [turnMap, setTurnMap] = useState<Record<string, AssistantTurn>>({});
  const [state, setState] = useState({ sessionId: 0, loading: true, hasMore: false, loadingMore: false, busy: false, historyUnread: false });
  const [models, setModels] = useState<AiModels | null>(null);
  const [model, setModel] = useState('');
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [withContext, setWithContext] = useState(true);
  const [sheet, setSheet] = useState<'history' | null>(null);
  const attach = useAttachments();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const listRef = useRef<FlatList<AssistantTurn>>(null);

  const apply = useCallback(({ keys: next, upsert, sessionId: id, loading, hasMore, loadingMore, busy, historyUnread }: AssistantUpdate) => {
    setKeys(next);
    setTurnMap((current) => {
      const map: Record<string, AssistantTurn> = {};
      for (const key of next) if (current[key]) map[key] = current[key];
      for (const turn of upsert) map[turn.key] = turn;
      return map;
    });
    setState({ sessionId: id, loading, hasMore, loadingMore, busy, historyUnread });
  }, []);

  useEffect(() => {
    const off = api.onUpdate(apply);
    api.open({ sessionId, dialogId, taskId, url, appWindow }).then((res) => {
      setOpened({ language: res.language, context: res.context, prompts: res.prompts });
      apply(res);
    }, (error: unknown) => {
      failed(error);
      router.back();
    });
    api.models().then((res) => {
      setModels(res);
      setModel(res.current);
    }).catch(() => setModels({ groups: [], current: '' })); // 取不到时当作没有模型，撤掉占位
    return () => {
      off();
      api.close().catch(() => {});
    };
  }, [api, apply, sessionId, dialogId, taskId, url, appWindow]);

  const turns = useMemo(() => keys.flatMap((key) => (turnMap[key] ? [turnMap[key]] : [])), [keys, turnMap]);
  const reversed = useMemo(() => [...turns].reverse(), [turns]);
  const last = turns.at(-1);
  const { busy } = state;

  const { open: openStatusMenu } = useTaskStatusMenu(colors);
  const actions = useMemo<AiActions>(() => ({
    stop: () => api.stop().catch(failed),
    resume: (msgId, confirmId, approved) => api.resume(msgId, confirmId, approved).catch(failed),
    dismissCard: (msgId, cardId) => api.cardAction(msgId, cardId, 'dismiss').catch(failed),
    batchCreate: (msgId, cardId, rows) => api.batchCreate(msgId, cardId, rows).then(({ created, errors }) => {
      const failures = Object.keys(errors).length;
      if (failures === 0) showToast({ message: t('创建成功'), type: 'success' });
      else showToast({ message: t(created > 0 ? '部分任务创建失败，失败原因见各条提示' : '任务创建失败，失败原因见各条提示'), type: 'error' });
      return errors;
    }, (error: unknown) => {
      failed(error);
      throw error;
    }),
    cardRun: (msgId, cardId, action, params) => api.cardRun(msgId, cardId, action, params),
    openTask: (taskId) => {
      taskApi.open(taskId).catch(failed);
    },
    taskStatus: openStatusMenu,
  }), [api, openStatusMenu]);

  const onPressRun = useRunPress();
  const handlers = useMemo<RichHandlers>(() => ({
    onPressRun,
    onPressImage: (block) => {
      if (!block.url) return;
      const paths = turns.flatMap((turn) => (turn.assistant ? bodyImages(turn.assistant.body) : []));
      openMediaPreview({ kind: 'pictures', paths, position: Math.max(0, paths.indexOf(block.url)), language: opened?.language ?? '' });
    },
  }), [onPressRun, turns, opened?.language]);

  const hasInput = !!text.trim() || (!editing && attach.attachments.length > 0);
  const canSend = hasInput && !busy && !state.loading && !attach.uploading;

  const regenerate = useCallback((messageId: number, edited?: string) => {
    api.regenerate(messageId, edited).catch(failed);
  }, [api]);

  /** 换权限模式：先显示新选择，保存失败时改回 */
  const selectMode = (value: AiMode) => {
    const prev = models?.mode?.current;
    const set = (next: AiMode) => setModels((current) => (current?.mode ? { ...current, mode: { ...current.mode, current: next } } : current));
    set(value);
    api.selectMode(value).catch((error: unknown) => {
      if (prev) set(prev);
      failed(error);
    });
  };

  /** 换模型：先显示新选择，保存失败时改回 */
  const selectModel = (id: string) => {
    const prev = model;
    setModel(id);
    api.selectModel(id).catch((error: unknown) => {
      setModel((current) => (current === id ? prev : current));
      failed(error);
    });
  };

  const send = () => {
    if (!canSend) return;
    const value = text.trim();
    setText('');
    Keyboard.dismiss();
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    if (editing) {
      setEditing(false);
      if (last?.assistant) regenerate(last.assistant.id, value);
      return;
    }
    const images = attach.attachments.map((item) => item.path!);
    attach.clear();
    api.send({ text: value, images, context: withContext && !!opened?.context }).catch((error: unknown) => {
      failed(error);
      setText((current) => current || value);
    });
  };

  const startEdit = useCallback((question: string) => {
    setEditing(true);
    setText(question);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, []);

  const cancelEdit = () => {
    setEditing(false);
    setText('');
  };

  const newSession = () => {
    if (busy || turns.length === 0) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setEditing(false);
    api.newSession().catch(failed);
  };

  const feedback = useCallback((messageId: number, current: Feedback, value: 'like' | 'dislike') => {
    const next = current === value ? '' : value;
    api.feedback(messageId, next).catch(failed);
    if (next !== 'dislike') return;
    // 点了没帮助再问原因（可跳过），同网页
    showInputSheet({
      title: t('没帮助'),
      placeholder: t('哪里没帮助？（可选）'),
      okText: t('提交'),
      cancelText: t('跳过'),
      multiline: true,
      maxLength: 500,
      onOk: async (reason) => {
        if (!reason.trim()) return;
        await api.feedback(messageId, 'dislike', reason.trim());
        showToast({ message: t('感谢反馈'), type: 'success' });
      },
    });
  }, [api]);

  const keyboard = useReanimatedKeyboardAnimation();
  const keyboardSpace = useAnimatedStyle(() => ({ height: Math.max(0, -keyboard.height.get() - insets.bottom) }));

  const context = opened?.context ? { ...opened.context, attached: withContext, onChange: setWithContext } : null;

  const renderEmpty = () => {
    if (state.loading || !opened) return <Skeleton colors={colors} />;
    return (
      <Welcome
        prompts={opened.prompts}
        colors={colors}
        onPick={(prompt) => {
          // 只填入，不弹键盘：看清再发
          setText(prompt);
        }}
      />
    );
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      <PageHeader
        title={t('AI 助手')}
        colors={colors}
        onBack={() => router.back()}
        right={(
          <>
            <Pressable hitSlop={6} accessibilityLabel={t('历史会话')} onPress={() => setSheet('history')} style={({ pressed: down }) => [styles.headerAction, down && styles.pressed]}>
              <View>
                <Icon icon={ClockFading} color={colors.text} size={22} />
                {state.historyUnread && <View style={[iconDot, { backgroundColor: colors.danger }]} />}
              </View>
            </Pressable>
            <Pressable
              hitSlop={6}
              accessibilityLabel={t('新会话')}
              disabled={busy || turns.length === 0}
              onPress={newSession}
              style={({ pressed: down }) => [styles.headerAction, (busy || turns.length === 0) && styles.disabled, down && styles.pressed]}
            >
              <Icon icon={MessageCirclePlus} color={colors.text} size={22} />
            </Pressable>
          </>
        )}
      />
      {turns.length === 0
        ? <View style={styles.list}>{renderEmpty()}</View>
        : (
          <FlatList
            ref={listRef}
            inverted
            data={reversed}
            keyExtractor={(turn) => turn.key}
            style={styles.list}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            onEndReachedThreshold={0.5}
            onEndReached={() => {
              if (state.hasMore && !state.loadingMore) api.loadMore().catch(failed);
            }}
            ListFooterComponent={state.loadingMore ? <ActivityIndicator style={styles.more} color={colors.text3} /> : undefined}
            renderItem={({ item }) => (
              <TurnView
                turn={item}
                busy={busy}
                colors={colors}
                actions={actions}
                handlers={handlers}
                onEdit={startEdit}
                onRegenerate={regenerate}
                onFeedback={feedback}
              />
            )}
          />
        )}
      <View style={[styles.composer, { paddingBottom: insets.bottom + spacing.sm }]}>
        <AiComposer
          inputRef={inputRef}
          value={text}
          onChangeText={setText}
          placeholder={editing ? t('编辑问题') : t('有什么可以帮你的？')}
          attachments={attach}
          models={models}
          model={model}
          onModel={selectModel}
          onMode={selectMode}
          running={busy}
          canSend={canSend}
          onSend={send}
          onStop={() => api.stop().catch(failed)}
          editing={editing}
          onCancelEdit={cancelEdit}
          context={context}
          variant="floating"
          fade={turns.length > 0}
          colors={colors}
        />
      </View>
      <Animated.View style={keyboardSpace} />
      {sheet === 'history' && <AssistantHistorySheet api={api} colors={colors} onClose={() => setSheet(null)} />}
    </View>
  );
}

/** 一轮：右侧浅底气泡是问题与图片（长按出菜单），下面是回复（不加底色，同网页）与操作行 */
const TurnView = memo(function TurnView({ turn, busy, colors, actions, handlers, onEdit, onRegenerate, onFeedback }: {
  turn: AssistantTurn; busy: boolean; colors: Colors; actions: AiActions; handlers: RichHandlers;
  onEdit: (question: string) => void;
  onRegenerate: (messageId: number) => void;
  onFeedback: (messageId: number, current: Feedback, value: 'like' | 'dislike') => void;
}) {
  const { user, assistant } = turn;
  const tone = useMemo(() => descriptionTone(colors), [colors]);
  const ended = !!assistant && assistant.status !== 'running' && assistant.status !== 'waiting_confirm';

  const openQuestionMenu = () => {
    if (!user) return;
    const canEdit = turn.last && !busy && !!assistant;
    showActionSheet({
      groups: [[
        ...canEdit ? [{ key: 'edit', label: t('编辑问题'), icon: Pencil, onPress: () => onEdit(user.text) }] : [],
        ...user.text ? [{ key: 'copy', label: t('复制'), icon: Copy, onPress: () => copyText(user.text) }] : [],
      ]],
    });
  };

  return (
    <View style={styles.turn}>
      {!!user?.images.length && <QuestionImages images={user.images} />}
      {!!user?.text && (
        <Pressable
          onLongPress={openQuestionMenu}
          style={({ pressed: down }) => [styles.question, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
        >
          <Text style={[typography.callout, { color: colors.text }]}>{user.text}</Text>
        </Pressable>
      )}
      {assistant && <AiBodyView msgId={assistant.id} body={assistant.body} tone={tone} colors={colors} users={{}} handlers={handlers} actions={actions} />}
      {assistant && ended && (
        <View style={styles.actions}>
          {!!assistant.text && <ActionIcon icon={Copy} label={t('复制')} colors={colors} onPress={() => copyText(assistant.text)} />}
          {assistant.status === 'done' && (
            <>
              <ActionIcon icon={ThumbsUp} label={t('有帮助')} colors={colors} active={assistant.feedback === 'like'} onPress={() => onFeedback(assistant.id, assistant.feedback, 'like')} />
              <ActionIcon icon={ThumbsDown} label={t('没帮助')} colors={colors} active={assistant.feedback === 'dislike'} onPress={() => onFeedback(assistant.id, assistant.feedback, 'dislike')} />
            </>
          )}
          {turn.last && !busy && (
            <ActionIcon icon={RotateCw} label={assistant.status === 'error' ? t('重试') : t('重新生成')} colors={colors} onPress={() => onRegenerate(assistant.id)} />
          )}
          <Text style={[typography.caption, styles.meta, { color: colors.text4 }]} numberOfLines={1}>
            {[assistant.model, assistant.time].filter(Boolean).join(' · ')}
          </Text>
        </View>
      )}
    </View>
  );
});

function ActionIcon({ icon, label, colors, active, onPress }: { icon: LucideIcon; label: string; colors: Colors; active?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={6} accessibilityLabel={label} style={({ pressed: down }) => [styles.actionIcon, down && styles.pressed]}>
      <Icon icon={icon} color={active ? colors.primary : colors.text3} size={16} />
    </Pressable>
  );
}

/** 欢迎页：图标、标题与建议（点了填入输入框） */
function Welcome({ prompts, colors, onPick }: { prompts: Opened['prompts']; colors: Colors; onPick: (text: string) => void }) {
  return (
    <ScrollView contentContainerStyle={styles.welcome} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <View style={[styles.welcomeIcon, { backgroundColor: colors.primarySoft }]}>
        <Icon icon={Sparkles} color={colors.primary} size={26} />
      </View>
      <Text style={[typography.title2, styles.welcomeTitle, { color: colors.text }]}>{t('欢迎使用 AI 助手')}</Text>
      <View style={styles.prompts}>
        {prompts.map((prompt) => (
          <Pressable
            key={prompt.text}
            onPress={() => onPick(prompt.text)}
            style={({ pressed: down }) => [styles.prompt, { backgroundColor: down ? colors.fillPressed : colors.surface2 }]}
          >
            <Icon icon={PROMPT_ICONS[prompt.icon] ?? Sparkles} color={colors.primary} size={16} />
            <Text style={[typography.subhead, styles.promptText, { color: colors.text }]}>{prompt.text}</Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

/** 打开会话时的骨架：两轮问答 */
function Skeleton({ colors }: { colors: Colors }) {
  const bar = { backgroundColor: colors.fill };
  return (
    <View style={styles.skeleton}>
      {[0, 1].map((n) => (
        <View key={n} style={styles.skeletonTurn}>
          <View style={[styles.skeletonQuestion, bar]} />
          <View style={[styles.skeletonLine, bar, { width: '92%' }]} />
          <View style={[styles.skeletonLine, bar, { width: '80%' }]} />
          <View style={[styles.skeletonLine, bar, { width: '50%' }]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  headerAction: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: pressed.iconOpacity },
  disabled: { opacity: 0.4 },
  list: { flex: 1 },
  // 倒序：paddingTop 是视觉上的底部
  listContent: { paddingHorizontal: spacing.page, paddingTop: spacing.lg, paddingBottom: spacing.lg },
  more: { paddingVertical: spacing.md },
  turn: { gap: spacing.sm, paddingTop: spacing.xl },
  question: { alignSelf: 'flex-end', maxWidth: '85%', borderRadius: radius.block, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginLeft: -spacing.xs },
  actionIcon: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  meta: { flexShrink: 1, marginLeft: spacing.xs },
  composer: { paddingHorizontal: spacing.md, paddingTop: spacing.xs },
  welcome: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: spacing.page, paddingVertical: spacing.xl, alignItems: 'center' },
  welcomeIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  welcomeTitle: { marginTop: spacing.md, marginBottom: spacing.xl },
  prompts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.sm },
  prompt: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
  promptText: { flexShrink: 1 },
  skeleton: { paddingHorizontal: spacing.page, paddingTop: spacing.lg, gap: spacing.xl },
  skeletonTurn: { gap: spacing.sm },
  skeletonQuestion: { alignSelf: 'flex-end', width: '40%', height: 32, borderRadius: radius.block },
  skeletonLine: { height: 14, borderRadius: 4 },
});
