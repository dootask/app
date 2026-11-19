import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { ArrowUp, ChevronDown, Copy, Image as ImageIcon, Pencil, RotateCw, X } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showActionSheet } from '../../ui/ActionSheet';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { MatrixLoader } from '../../ui/MatrixLoader';
import { inputTypography, pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { AiProcessView, type AiProcessBlock } from '../dialog/ai/AiBody';
import { pickImages } from '../dialog/info/pickAvatar';
import { AI_IMAGE_MAX, uploadAiImage } from './images';

export const GENERATE_TEXTS = [
  'AI 生成', '生成', '重新生成', '重试', '应用此内容', '停止', '已停止', '生成失败', '生成中', '继续追问',
  '上传图片', '上传失败', '编辑问题', '复制', '复制成功',
] as const;

export interface GenerateModels {
  groups: { label: string; options: { id: string; label: string }[] }[];
  /** 上次用的（或默认的）模型 id */
  current: string;
}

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

/** 待发送的图片：选好即上传，path 为空时还在传 */
interface Attachment {
  key: number;
  uri: string;
  path: string | null;
}

let seq = 0;

/**
 * AI 生成弹窗：写要求、选模型、可带图片，边生成边预览，可接着追问（同网页 AI 助手的生成场景）
 * - 第一轮是大输入框；生成后变成倒序的对话列表（新的在下，同聊天），底部输入框接着追问
 * - 最后一轮可重新生成；长按最后一轮的要求可编辑后重新生成（同网页「编辑问题」，图片保留）
 * - 每轮有内容的结果都能「应用此内容」，交给调用方后关闭；关闭时停止还在生成的
 * 会话输入区（生成消息）、新建任务（生成标题、描述与子任务）共用
 * - allowEmpty：第一轮要求可以不写（按已有内容直接生成）；之后要写要求或带图片
 * - isEmpty：结果里没有可用的内容
 */
export function AiGenerateSheet<R>({ source, colors, placeholder, allowEmpty, isEmpty, renderResult, onApply, onClose }: {
  source: GenerateSource<R>; colors: Colors; placeholder: string; allowEmpty?: boolean;
  isEmpty: (result: R) => boolean; renderResult: (result: R) => ReactNode; onApply: (result: R) => void; onClose: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [models, setModels] = useState<GenerateModels | null>(null);
  const [model, setModel] = useState('');
  const [turns, setTurns] = useState<Turn<R>[]>([]);
  /** 在编辑最后一轮的要求 */
  const [editing, setEditing] = useState(false);
  const conversation = useRef(0);
  /** 正在生成的那轮的生成 id（停止、关闭时用） */
  const active = useRef<string | null>(null);
  const promptRef = useRef<ComponentRef<typeof TextInput>>(null);

  // 不用 autoFocus（原生挂上就聚焦，会被 BottomSheet 打开时收键盘收掉）；在 effect 里立即聚焦，键盘跟弹窗一起升起，不分两段
  useEffect(() => {
    promptRef.current?.focus();
  }, []);

  useEffect(() => {
    source.models().then((res) => {
      setModels(res);
      setModel((value) => value || res.current);
    }).catch(() => {});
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

  const options = models?.groups.flatMap((group) => group.options) ?? [];
  const modelLabel = options.find((option) => option.id === model)?.label ?? '';
  const last = turns.at(-1);
  const running = last?.status === 'running';
  const uploading = attachments.some((item) => !item.path);
  const hasInput = !!prompt.trim() || (editing ? !!last?.images.length : attachments.length > 0 || (allowEmpty && turns.length === 0));
  const canSend = hasInput && !!model && !running && !uploading;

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
    const key = ++seq;
    const images = attachments.map((item) => item.path!);
    setTurns((items) => [...items, { key, prompt: text, images: attachments.map((item) => item.uri), id: null, messageId: 0, status: 'running', process: [], result: null, error: '' }]);
    setAttachments([]);
    launch(key, { prompt: text, model, conversationId: conversation.current || undefined, images });
  };

  const stop = () => {
    if (active.current) source.cancel(active.current).catch(() => {});
  };

  const pickModel = () => {
    if (!models || running) return;
    showActionSheet({
      groups: models.groups.map((group) => group.options.map((option) => ({
        key: option.id,
        label: option.label,
        checked: option.id === model,
        onPress: () => setModel(option.id),
      }))),
    });
  };

  // 选好即逐张上传；传不上的移除并提示
  const addImages = async () => {
    const picked = await pickImages(AI_IMAGE_MAX - attachments.length).catch(() => []);
    for (const image of picked) {
      const key = ++seq;
      setAttachments((items) => [...items, { key, uri: image.uri, path: null }].slice(0, AI_IMAGE_MAX));
      uploadAiImage(image).then((path) => {
        setAttachments((items) => items.map((item) => (item.key === key ? { ...item, path } : item)));
      }, () => {
        setAttachments((items) => items.filter((item) => item.key !== key));
        showToast({ message: t('上传失败'), type: 'error' });
      });
    }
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

  // 底栏同网页 AI 助手：左边灰底胶囊选模型，右边图片、发送（生成中为停止）
  const modelPill = options.length > 0 && (
    <Pressable
      onPress={pickModel}
      disabled={running}
      style={({ pressed: down }) => [styles.model, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
    >
      <Text style={[typography.footnote, styles.modelLabel, { color: colors.text2 }]} numberOfLines={1}>{modelLabel}</Text>
      <Icon icon={ChevronDown} color={colors.text3} size={14} />
    </Pressable>
  );

  const imageButton = !editing && (
    <Pressable
      onPress={() => void addImages()}
      disabled={running || attachments.length >= AI_IMAGE_MAX}
      hitSlop={6}
      accessibilityLabel={t('上传图片')}
      style={({ pressed: down }) => [styles.imageButton, (running || attachments.length >= AI_IMAGE_MAX) && styles.disabled, down && styles.pressed]}
    >
      <Icon icon={ImageIcon} color={colors.text2} size={22} />
    </Pressable>
  );

  const thumbs = attachments.length > 0 && !editing && (
    <View style={styles.thumbs}>
      {attachments.map((item) => (
        <View key={item.key} style={styles.thumb}>
          <Image source={item.uri} contentFit="cover" style={styles.thumbImage} />
          {!item.path && (
            <View style={[styles.thumbMask, { backgroundColor: colors.overlay }]}>
              <ActivityIndicator size="small" color="#FFFFFF" />
            </View>
          )}
          <Pressable
            onPress={() => setAttachments((items) => items.filter((other) => other.key !== item.key))}
            hitSlop={8}
            style={[styles.thumbRemove, { backgroundColor: colors.overlay }]}
          >
            <Icon icon={X} color="#FFFFFF" size={12} />
          </Pressable>
        </View>
      ))}
    </View>
  );

  const first = turns.length === 0;
  return (
    <BottomSheet title={t('AI 生成')} onClose={onClose}>
      {({ close }) => (
        <View style={styles.body}>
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
                  onRegenerate={() => regenerate()}
                  onApply={(result) => {
                    onApply(result);
                    close();
                  }}
                />
              )}
            />
          )}
          <View style={[styles.composer, !first && [styles.composerDivided, { borderTopColor: colors.separator }]]}>
            {editing && (
              <View style={styles.editBar}>
                <Icon icon={Pencil} color={colors.text3} size={14} />
                <Text style={[typography.footnote, styles.editLabel, { color: colors.text3 }]}>{t('编辑问题')}</Text>
                <Pressable onPress={cancelEdit} hitSlop={8} style={({ pressed: down }) => down && styles.pressed}>
                  <Icon icon={X} color={colors.text3} size={16} />
                </Pressable>
              </View>
            )}
            {thumbs}
            <TextInput
              ref={promptRef}
              value={prompt}
              onChangeText={setPrompt}
              placeholder={first ? placeholder : editing ? t('编辑问题') : t('继续追问')}
              placeholderTextColor={colors.text4}
              selectionColor={colors.primary}
              multiline
              style={[inputTypography.body, styles.input, first && styles.inputFirst, { color: colors.text }]}
            />
            <View style={styles.tools}>
              {modelPill}
              <View style={styles.spacer} />
              {imageButton}
              <Pressable
                onPress={running ? stop : send}
                disabled={!running && !canSend}
                hitSlop={6}
                accessibilityLabel={running ? t('停止') : t('生成')}
                style={({ pressed: down }) => [
                  styles.send,
                  { backgroundColor: colors.primary },
                  !running && !canSend && styles.disabled,
                  down && { opacity: pressed.primaryOpacity },
                ]}
              >
                {running
                  ? <View style={[styles.stopMark, { backgroundColor: '#FFFFFF' }]} />
                  : <Icon icon={ArrowUp} color="#FFFFFF" size={20} />}
              </Pressable>
            </View>
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

/** 一轮：右侧浅底气泡是要求与图片（第一轮没写时不显示），长按出菜单；下面依次排执行过程（同会话里的 AI 回复）、结果（不加底色，同网页 AI 助手）与操作 */
function TurnView<R>({ turn, last, colors, isEmpty, renderResult, onQuestionMenu, onRegenerate, onApply }: {
  turn: Turn<R>; last: boolean; colors: Colors; isEmpty: (result: R) => boolean; renderResult: (result: R) => ReactNode;
  onQuestionMenu: () => void; onRegenerate: () => void; onApply: (result: R) => void;
}) {
  const running = turn.status === 'running';
  const result = turn.result !== null && !isEmpty(turn.result) ? turn.result : null;
  return (
    <View style={[styles.turn, !last && styles.turnGap]}>
      {turn.images.length > 0 && (
        <View style={styles.questionImages}>
          {turn.images.map((uri) => <Image key={uri} source={uri} contentFit="cover" style={styles.thumbImage} />)}
        </View>
      )}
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
              style={({ pressed: down }) => [styles.apply, { backgroundColor: colors.primary }, down && { opacity: pressed.primaryOpacity }]}
            >
              <Text style={[typography.footnote, styles.applyText]}>{t('应用此内容')}</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const SEND = 40;
/** 模型胶囊比发送按钮矮一档（同网页 13px 字、32 高） */
const PILL = 30;
const THUMB = 56;

const styles = StyleSheet.create({
  body: { flexShrink: 1, paddingHorizontal: spacing.page, paddingTop: spacing.xs, gap: spacing.md },
  composer: { gap: spacing.md },
  composerDivided: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.md },
  // 输入框不加底色（同网页）；第一轮至少两行
  input: { maxHeight: 120, padding: 0, textAlignVertical: 'top' },
  inputFirst: { minHeight: 56, maxHeight: 160 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  model: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: PILL, paddingLeft: spacing.md, paddingRight: spacing.sm, borderRadius: PILL / 2, flexShrink: 1 },
  modelLabel: { flexShrink: 1 },
  pressed: { opacity: pressed.iconOpacity },
  disabled: { opacity: 0.4 },
  imageButton: { width: SEND, height: SEND, alignItems: 'center', justifyContent: 'center' },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  thumb: { width: THUMB, height: THUMB },
  thumbImage: { width: THUMB, height: THUMB, borderRadius: radius.block },
  thumbMask: { ...StyleSheet.absoluteFill, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
  thumbRemove: { position: 'absolute', top: 2, right: 2, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  // 撑到弹窗两边，滚动条贴边；左右留白放到内容里
  turns: { flexShrink: 1, marginHorizontal: -spacing.page },
  // 倒序列表里轮与轮之间的间距放在上面那轮的下边，最新一轮（贴底）不留
  turnsContent: { paddingHorizontal: spacing.page },
  turn: { gap: spacing.sm },
  turnGap: { paddingBottom: spacing.lg },
  questionImages: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing.xs },
  question: { alignSelf: 'flex-end', maxWidth: '85%', borderRadius: radius.block, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  result: { gap: spacing.sm },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  actions: { flexDirection: 'row', alignItems: 'center', minHeight: 30 },
  action: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  spacer: { flex: 1 },
  apply: { height: 30, paddingHorizontal: spacing.md, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  applyText: { fontWeight: '600', color: '#FFFFFF' },
  editBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  editLabel: { flex: 1 },
  send: { width: SEND, height: SEND, borderRadius: SEND / 2, alignItems: 'center', justifyContent: 'center' },
  stopMark: { width: 12, height: 12, borderRadius: 2 },
});
