import * as Clipboard from 'expo-clipboard';
import { Copy, Pencil, RotateCw, Sparkles } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showActionSheet } from '../../ui/ActionSheet';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { MatrixLoader } from '../../ui/MatrixLoader';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { AiProcessView, type AiProcessBlock } from '../dialog/ai/AiBody';
import { AiComposer, COMPOSER_TEXTS, QuestionImages, useAttachments, type AiModels } from './AiComposer';

export const GENERATE_TEXTS = [
  ...COMPOSER_TEXTS, 'AI 生成', '重新生成', '重试', '应用此内容', '已停止', '生成失败', '生成中', '继续追问', '复制', '复制成功', '输入要求', '试试这样说',
] as const;

export type GenerateModels = AiModels;

export type GenerateStatus = 'running' | 'done' | 'error' | 'cancelled';

export interface GenerateEvent<R> {
  id: string;
  status: GenerateStatus;
  error?: string;
  /** 执行过程组（思考、工具调用） */
  process: AiProcessBlock[];
  /** 目前生成到的结果 */
  result: R;
}

/**
 * 发起一轮：第一轮不带 conversationId；追问带上；重新生成最后一轮带 regenerateId（那轮的回复），prompt 给那轮的要求，
 * edited 为改了那轮的要求（图片保留）；images 为这轮带的图片（compose.upload 返回的路径）
 */
export interface GenerateRequest {
  prompt: string;
  model: string;
  conversationId?: number;
  regenerateId?: number;
  edited?: boolean;
  images?: string[];
}

/** 发起后返回：生成 id（停止、推送用）、所在会话、回复的消息 id */
export interface GenerateStarted {
  id: string;
  conversationId: number;
  messageId: number;
}

/** 生成的来源：可选模型、发起、停止、订阅生成内容 */
export interface GenerateSource<R> {
  models: () => Promise<GenerateModels>;
  start: (request: GenerateRequest) => Promise<GenerateStarted>;
  cancel: (id: string) => Promise<unknown>;
  subscribe: (listener: (event: GenerateEvent<R>) => void) => () => void;
}

interface Turn<R> {
  key: number;
  prompt: string;
  /** 带的图片（本地地址，显示用） */
  images: string[];
  /** 生成 id，发起后才有 */
  id: string | null;
  /** 回复的消息 id（重新生成用），发起失败时为 0 */
  messageId: number;
  status: GenerateStatus;
  process: AiProcessBlock[];
  result: R | null;
  error: string;
}

/** 第一轮输入框上方的说明（调用方翻译好） */
export interface GenerateIntro {
  title: string;
  description: string;
  examples?: string[];
}

let seq = 0;

/**
 * AI 生成弹窗：写要求、选模型、可带图片，边生成边预览，可接着追问（同网页 AI 助手的生成场景）
 * - 第一轮上方是说明（intro：标题、说明与示例，点示例填入输入框）；生成后变成倒序的对话列表（新的在下，同聊天），底部输入框接着追问
 * - 最后一轮可重新生成；长按最后一轮的要求可编辑后重新生成（同网页「编辑问题」，图片保留）
 * - 每轮有内容的结果都能「应用此内容」（applyText 可换文字），交给调用方后关闭；onApply 返回 Promise 时按钮转圈，成功才关、失败留着（提示由调用方给）
 * - 关闭时停止还在生成的
 * 会话输入区（生成消息）、新建任务（生成标题、描述与子任务）、网页的生成类场景（新建项目、汇报等）共用
 * - allowEmpty：第一轮要求可以不写（按已有内容直接生成）；之后要写要求或带图片
 * - autoSubmit：打开即以空要求生成第一轮（不显示说明、不弹键盘），之后照常追问；须同时 allowEmpty
 * - isEmpty：结果里没有可用的内容
 */
export function AiGenerateSheet<R>({ source, colors, intro, allowEmpty, autoSubmit, applyText, isEmpty, renderResult, onApply, onClose }: {
  source: GenerateSource<R>; colors: Colors; intro: GenerateIntro; allowEmpty?: boolean; autoSubmit?: boolean; applyText?: string;
  isEmpty: (result: R) => boolean; renderResult: (result: R) => ReactNode; onApply: (result: R) => void | Promise<unknown>; onClose: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  const attach = useAttachments();
  const { attachments } = attach;
  const [models, setModels] = useState<GenerateModels | null>(null);
  const [model, setModel] = useState('');
  const [turns, setTurns] = useState<Turn<R>[]>([]);
  /** 在编辑最后一轮的要求 */
  const [editing, setEditing] = useState(false);
  const conversation = useRef(0);
  /** 正在生成的那轮的生成 id（停止、关闭时用） */
  const active = useRef<string | null>(null);
  const promptRef = useRef<ComponentRef<typeof TextInput>>(null);
  /** 在应用的那轮（等调用方结果） */
  const [applying, setApplying] = useState<number | null>(null);

  // 不用 autoFocus（原生挂上就聚焦，会被 BottomSheet 打开时收键盘收掉）；在 effect 里立即聚焦，键盘跟弹窗一起升起，不分两段
  // 打开即生成时不弹键盘，让出位置看结果
  useEffect(() => {
    if (!autoSubmit) promptRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    source.models().then((res) => {
      setModels(res);
      setModel((value) => value || res.current);
    }).catch(() => setModels({ groups: [], current: '' })); // 取不到时当作没有模型，撤掉占位
  }, [source]);

  useEffect(() => {
    const off = source.subscribe(({ id, status, error, process, result }) => {
      if (status !== 'running' && active.current === id) active.current = null;
      setTurns((items) => items.map((turn) => (turn.id === id
        ? { ...turn, process, result, status, error: status === 'error' ? error || t('生成失败') : '' }
        : turn)));
    });
    return () => {
      off();
      if (active.current) source.cancel(active.current).catch(() => {});
    };
  }, [source]);

  const patch = (key: number, change: Partial<Turn<R>>) => {
    setTurns((items) => items.map((turn) => (turn.key === key ? { ...turn, ...change } : turn)));
  };

  const last = turns.at(-1);
  const running = last?.status === 'running';
  const hasInput = !!prompt.trim() || (editing ? !!last?.images.length : attachments.length > 0 || (!!allowEmpty && turns.length === 0));
  const canSend = hasInput && !!model && !running && !attach.uploading;

  const launch = (key: number, request: GenerateRequest) => {
    source.start(request).then((started) => {
      conversation.current = started.conversationId;
      active.current = started.id;
      patch(key, { id: started.id, messageId: started.messageId });
    }, (err: unknown) => {
      patch(key, { status: 'error', error: (err instanceof Error && err.message) || t('生成失败') });
    });
  };

  // 重新生成最后一轮（edited 为改过的要求）：服务端截掉那轮的回复再生成；发起就失败的（没有回复）按追问重发
  const regenerate = (edited?: string) => {
    if (!last || running || !model) return;
    const text = edited ?? last.prompt;
    patch(last.key, { prompt: text, id: null, status: 'running', process: [], result: null, error: '' });
    launch(last.key, last.messageId
      ? { prompt: text, model, regenerateId: last.messageId, edited: edited !== undefined }
      : { prompt: text, model, conversationId: conversation.current || undefined });
  };

  const ask = (text: string) => {
    const key = ++seq;
    const images = attachments.map((item) => item.path!);
    setTurns((items) => [...items, { key, prompt: text, images: attachments.map((item) => item.uri), id: null, messageId: 0, status: 'running', process: [], result: null, error: '' }]);
    attach.clear();
    launch(key, { prompt: text, model, conversationId: conversation.current || undefined, images });
  };

  const send = () => {
    if (!canSend) return;
    const text = prompt.trim();
    setPrompt('');
    // 收起键盘让出位置看结果
    Keyboard.dismiss();
    if (editing) {
      setEditing(false);
      regenerate(text);
      return;
    }
    ask(text);
  };

  // 打开即生成：模型取到后发第一轮（只发一次）
  const autoSent = useRef(false);
  useEffect(() => {
    if (!autoSubmit || !model || autoSent.current) return;
    autoSent.current = true;
    ask('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSubmit, model]);

  const stop = () => {
    if (active.current) source.cancel(active.current).catch(() => {});
  };

  const startEdit = () => {
    if (!last || running) return;
    setEditing(true);
    setPrompt(last.prompt);
    setTimeout(() => promptRef.current?.focus(), 0);
  };

  const cancelEdit = () => {
    setEditing(false);
    setPrompt('');
  };

  const openQuestionMenu = (turn: Turn<R>) => {
    const canEdit = turn === last && !running;
    showActionSheet({
      groups: [[
        ...canEdit ? [{ key: 'edit', label: t('编辑问题'), icon: Pencil, onPress: startEdit }] : [],
        {
          key: 'copy',
          label: t('复制'),
          icon: Copy,
          onPress: () => {
            Clipboard.setStringAsync(turn.prompt).then(() => showToast({ message: t('复制成功'), type: 'success' })).catch(() => {});
          },
        },
      ]],
    });
  };

  const first = turns.length === 0;
  return (
    <BottomSheet title={t('AI 生成')} onClose={onClose}>
      {({ close }) => (
        <View style={styles.body}>
          {first && <Intro intro={intro} colors={colors} onPick={setPrompt} />}
          {!first && (
            // 倒序（同聊天）：新的一轮贴在底部，生成中内容往上长，不用跟着滚
            <FlatList
              inverted
              data={[...turns].reverse()}
              keyExtractor={(turn) => String(turn.key)}
              style={styles.turns}
              contentContainerStyle={styles.turnsContent}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item: turn }) => (
                <TurnView
                  turn={turn}
                  last={turn === last}
                  colors={colors}
                  isEmpty={isEmpty}
                  renderResult={renderResult}
                  onQuestionMenu={() => openQuestionMenu(turn)}
                  applyText={applyText}
                  applying={applying === turn.key}
                  onRegenerate={() => regenerate()}
                  onApply={(result) => {
                    if (applying !== null) return;
                    const done = onApply(result);
                    if (!(done instanceof Promise)) {
                      close();
                      return;
                    }
                    setApplying(turn.key);
                    done.then(close, () => setApplying(null));
                  }}
                />
              )}
            />
          )}
          <AiComposer
            inputRef={promptRef}
            value={prompt}
            onChangeText={setPrompt}
            placeholder={first ? t('输入要求') : editing ? t('编辑问题') : t('继续追问')}
            attachments={attach}
            models={models}
            model={model}
            onModel={setModel}
            running={running}
            canSend={canSend}
            onSend={send}
            onStop={stop}
            editing={editing}
            onCancelEdit={cancelEdit}
            variant="inset"
            fade={!first}
            colors={colors}
          />
        </View>
      )}
    </BottomSheet>
  );
}

/** 第一轮的说明：图标、标题、说明，下面是示例（点了填入输入框） */
function Intro({ intro, colors, onPick }: { intro: GenerateIntro; colors: Colors; onPick: (text: string) => void }) {
  return (
    <View style={styles.intro}>
      <View style={[styles.introIcon, { backgroundColor: colors.primarySoft }]}>
        <Icon icon={Sparkles} color={colors.primary} size={22} />
      </View>
      <Text style={[typography.title2, styles.introTitle, { color: colors.text }]}>{intro.title}</Text>
      <Text style={[typography.subhead, { color: colors.text2 }]}>{intro.description}</Text>
      {!!intro.examples?.length && (
        <>
          <Text style={[typography.caption, styles.examplesLabel, { color: colors.text3 }]}>{t('试试这样说')}</Text>
          {intro.examples.map((example) => (
            <Pressable
              key={example}
              onPress={() => onPick(example)}
              style={({ pressed: down }) => [styles.example, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
            >
              <Text style={[typography.subhead, { color: colors.text }]}>{example}</Text>
            </Pressable>
          ))}
        </>
      )}
    </View>
  );
}

/** 一轮：右侧浅底气泡是要求与图片（第一轮没写时不显示），长按出菜单；下面依次排执行过程（同会话里的 AI 回复）、结果（不加底色，同网页 AI 助手）与操作 */
function TurnView<R>({ turn, last, colors, isEmpty, renderResult, applyText, applying, onQuestionMenu, onRegenerate, onApply }: {
  turn: Turn<R>; last: boolean; colors: Colors; isEmpty: (result: R) => boolean; renderResult: (result: R) => ReactNode;
  applyText?: string; applying: boolean; onQuestionMenu: () => void; onRegenerate: () => void; onApply: (result: R) => void;
}) {
  const running = turn.status === 'running';
  const result = turn.result !== null && !isEmpty(turn.result) ? turn.result : null;
  return (
    <View style={[styles.turn, !last && styles.turnGap]}>
      {turn.images.length > 0 && <QuestionImages images={turn.images} />}
      {!!turn.prompt && (
        <Pressable
          onLongPress={onQuestionMenu}
          style={({ pressed: down }) => [styles.question, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
        >
          <Text style={[typography.callout, { color: colors.text }]}>{turn.prompt}</Text>
        </Pressable>
      )}
      <View style={styles.result}>
        {turn.process.length > 0 && <AiProcessView blocks={turn.process} colors={colors} />}
        {result !== null && renderResult(result)}
        {running && (
          <View style={styles.status}>
            <MatrixLoader size={14} color={colors.text3} />
            <Text style={[typography.footnote, { color: colors.text3 }]}>{t('生成中')}</Text>
          </View>
        )}
        {turn.status === 'error' && <Text style={[typography.footnote, { color: colors.danger }]}>{turn.error}</Text>}
        {turn.status === 'cancelled' && <Text style={[typography.footnote, { color: colors.text3 }]}>{t('已停止')}</Text>}
      </View>
      {!running && (last || result !== null) && (
        <View style={styles.actions}>
          {last && (
            <Pressable onPress={onRegenerate} hitSlop={8} style={({ pressed: down }) => [styles.action, down && styles.pressed]}>
              <Icon icon={RotateCw} color={colors.text2} size={14} />
              <Text style={[typography.footnote, { color: colors.text2 }]}>{turn.status === 'error' ? t('重试') : t('重新生成')}</Text>
            </Pressable>
          )}
          <View style={styles.spacer} />
          {result !== null && (
            <Pressable
              onPress={() => onApply(result)}
              disabled={applying}
              style={({ pressed: down }) => [styles.apply, { backgroundColor: colors.primary }, down && { opacity: pressed.primaryOpacity }]}
            >
              {applying && <ActivityIndicator size="small" color="#FFFFFF" />}
              <Text style={[typography.footnote, styles.applyText]}>{applyText || t('应用此内容')}</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flexShrink: 1, paddingHorizontal: spacing.page, paddingTop: spacing.xs, gap: spacing.md },
  intro: { paddingHorizontal: spacing.xs, paddingTop: spacing.sm, paddingBottom: spacing.lg + spacing.sm, gap: spacing.sm },
  introIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xs },
  introTitle: { marginBottom: -spacing.xs },
  examplesLabel: { marginTop: spacing.md },
  example: { alignSelf: 'flex-start', maxWidth: '100%', borderRadius: 14, paddingVertical: 9, paddingHorizontal: 14 },
  pressed: { opacity: pressed.iconOpacity },
  // 撑到弹窗两边，滚动条贴边；左右留白放到内容里
  turns: { flexShrink: 1, marginHorizontal: -spacing.page },
  // 倒序列表里轮与轮之间的间距放在上面那轮的下边，最新一轮（贴底）不留
  turnsContent: { paddingHorizontal: spacing.page },
  turn: { gap: spacing.sm },
  turnGap: { paddingBottom: spacing.lg },
  question: { alignSelf: 'flex-end', maxWidth: '85%', borderRadius: radius.block, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  result: { gap: spacing.sm },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  actions: { flexDirection: 'row', alignItems: 'center', minHeight: 30 },
  action: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  spacer: { flex: 1 },
  apply: { flexDirection: 'row', gap: spacing.xs, height: 30, paddingHorizontal: spacing.md, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  applyText: { fontWeight: '600', color: '#FFFFFF' },
});
