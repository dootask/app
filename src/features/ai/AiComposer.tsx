import { Image } from 'expo-image';
import { ArrowUp, Camera, ChevronDown, Clipboard, FileText, Folder, Image as ImageIcon, LocateFixed, MessageSquare, Pencil, Plus, Sparkles, SquareCheckBig, X, type LucideIcon } from 'lucide-react-native';
import { useCallback, useState, type Ref, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useAppTheme } from '../../bridge/messages/theme';
import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showActionSheet, type MenuItem } from '../../ui/ActionSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { inputTypography, pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { CameraDenied } from '../dialog/composer/pickFiles';
import { pickImages, takePhoto } from '../dialog/info/pickAvatar';
import type { AssistantContext } from './assistantApi';
import { AI_IMAGE_MAX, uploadAiImage } from './images';
import { aiModeColor, aiModeName, MODEL_MODE_TEXTS, showModelModeSheet, type AiMode } from './ModelModeSheet';

/** 页面标签图标按类型（与网页 AssistantComposer 的 CONTEXT_ICONS 一致） */
const CONTEXT_ICONS: Record<AssistantContext['type'], LucideIcon> = {
  task: SquareCheckBig,
  dialog: MessageSquare,
  project: Folder,
  file: FileText,
  report: Clipboard,
  page: LocateFixed,
};

export const COMPOSER_TEXTS = [...MODEL_MODE_TEXTS, '上传失败', '添加', '拍摄', '相册', '附带当前页面：(*)', '未开启相机权限', '编辑问题', '移除', '停止', '发送', 'AI 助手'] as const;

export interface AiModels {
  groups: { label: string; options: { id: string; label: string }[] }[];
  /** 上次用的（或默认的）模型 id */
  current: string;
  /** 权限模式（只有 AI 助手私聊有） */
  mode?: { current: AiMode; options: AiMode[] };
}

/** 待发送的图片：选好即上传，path 为空时还在传 */
export interface Attachment {
  key: number;
  uri: string;
  path: string | null;
}

let seq = 0;

/** 待发送的图片：拍摄或从相册选，选好即逐张上传，传不上的移除并提示 */
export function useAttachments() {
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const add = useCallback(async (from: 'camera' | 'library', count: number) => {
    let picked: { uri: string; width: number; height: number }[] = [];
    try {
      picked = from === 'camera' ? await takePhoto() : await pickImages(AI_IMAGE_MAX - count);
    } catch (error) {
      if (error instanceof CameraDenied) showToast({ message: t('未开启相机权限'), type: 'error' });
      return;
    }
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
  }, []);
  return {
    attachments,
    uploading: attachments.some((item) => !item.path),
    add: (from: 'camera' | 'library') => void add(from, attachments.length),
    remove: (key: number) => setAttachments((items) => items.filter((item) => item.key !== key)),
    clear: () => setAttachments([]),
  };
}

export type Attachments = ReturnType<typeof useAttachments>;

/**
 * AI 输入区：从上到下是编辑提示、待发图片、标签行（模型、上下文），再下面是圆角输入框，左边「+」（拍摄、相册，移除过的上下文从这里加回），右边发送（生成中为停止）
 * - floating：白底卡片带柔和阴影，用在整页（AI 助手）；inset：浅灰底不浮起，嵌在弹窗里（AI 生成）
 * - fade：上方有内容滚过时，用渐隐代替分割线
 * AI 生成弹窗、AI 助手页共用
 */
export function AiComposer({
  inputRef, value, onChangeText, placeholder, attachments, models, model, onModel, onMode,
  running, canSend, onSend, onStop, editing, onCancelEdit, context, variant, fade, colors,
}: {
  inputRef: Ref<ComponentRef<typeof TextInput>>;
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  attachments: Attachments;
  models: AiModels | null;
  model: string;
  onModel: (id: string) => void;
  /** 切换权限模式（models 带 mode 时） */
  onMode?: (mode: AiMode) => void;
  running: boolean;
  canSend: boolean;
  onSend: () => void;
  onStop: () => void;
  /** 在编辑问题（不能带图片） */
  editing: boolean;
  onCancelEdit: () => void;
  /** 发送时附带的上下文（打开时所在的页面 / 对象）：标签可移除，移除后从「+」加回 */
  context?: (AssistantContext & { attached: boolean; onChange: (attached: boolean) => void }) | null;
  variant: 'floating' | 'inset';
  fade?: boolean;
  colors: Colors;
}) {
  const { themeName } = useAppTheme();
  const options = models?.groups.flatMap((group) => group.options) ?? [];
  const modelLabel = options.find((option) => option.id === model)?.label ?? '';
  // 模型列表回来前先占位（同样大小的标签，文字处为灰条），回来后不跳；回来是空的（没配模型）才不显示
  const showModel = !models || options.length > 0;
  const full = attachments.attachments.length >= AI_IMAGE_MAX;
  const inset = variant === 'inset';
  const showContext = !!context?.attached && !editing;
  const canAttach = !!context && !context.attached;
  const addDisabled = running || (full && !canAttach);

  const pickModel = () => {
    if (!models || running) return;
    if (models.mode) {
      showModelModeSheet({ groups: models.groups, model, onModel, mode: models.mode, onMode, name: t('AI 助手') });
      return;
    }
    showActionSheet({
      groupTitles: models.groups.map((group) => group.label),
      groups: models.groups.map((group) => group.options.map((option) => ({
        key: option.id,
        label: option.label,
        checked: option.id === model,
        onPress: () => onModel(option.id),
      }))),
    });
  };

  const openAdd = () => {
    const groups: MenuItem[][] = [];
    if (!full) {
      groups.push([
        { key: 'camera', label: t('拍摄'), icon: Camera, onPress: () => attachments.add('camera') },
        { key: 'library', label: t('相册'), icon: ImageIcon, onPress: () => attachments.add('library') },
      ]);
    }
    if (canAttach) {
      groups.push([{ key: 'context', label: t('附带当前页面：(*)', context.label), icon: CONTEXT_ICONS[context.type], onPress: () => context.onChange(true) }]);
    }
    showActionSheet({ groups });
  };

  // 标签：卡片外用浅底，弹窗里输入框已是浅底，标签改细描边
  const chip = inset ? { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.separator } : { backgroundColor: colors.fill };
  const box = inset
    ? { backgroundColor: colors.fill }
    : { backgroundColor: colors.surface, boxShadow: themeName === 'dark' ? DARK_SHADOW : LIGHT_SHADOW };
  const sendState = running
    ? { backgroundColor: colors.text }
    : canSend
      ? { backgroundColor: colors.primary, boxShadow: SEND_SHADOW }
      : { backgroundColor: inset ? colors.fillButton : colors.fill };

  return (
    <View style={styles.composer}>
      {fade && <View pointerEvents="none" style={[styles.fade, { backgroundImage: `linear-gradient(to bottom, ${colors.surface}00, ${colors.surface})` }]} />}
      {editing && (
        <View style={styles.editBar}>
          <Icon icon={Pencil} color={colors.text3} size={14} />
          <Text style={[typography.footnote, styles.editLabel, { color: colors.text3 }]}>{t('编辑问题')}</Text>
          <Pressable onPress={onCancelEdit} hitSlop={8} style={({ pressed: down }) => down && styles.pressed}>
            <Icon icon={X} color={colors.text3} size={16} />
          </Pressable>
        </View>
      )}
      {attachments.attachments.length > 0 && !editing && (
        <View style={styles.thumbs}>
          {attachments.attachments.map((item) => (
            <View key={item.key} style={styles.thumb}>
              <Image source={item.uri} contentFit="cover" style={styles.thumbImage} />
              {!item.path && (
                <View style={[styles.thumbMask, { backgroundColor: colors.overlay }]}>
                  <ActivityIndicator size="small" color="#FFFFFF" />
                </View>
              )}
              <Pressable
                onPress={() => attachments.remove(item.key)}
                hitSlop={8}
                accessibilityLabel={t('移除')}
                style={[styles.thumbRemove, { backgroundColor: colors.text, borderColor: colors.surface }]}
              >
                <Icon icon={X} color={colors.surface} size={11} />
              </Pressable>
            </View>
          ))}
        </View>
      )}
      {(showModel || showContext) && (
        <View style={styles.chips}>
          {showModel && (
            <Pressable
              onPress={pickModel}
              disabled={running || !models}
              style={({ pressed: down }) => [styles.chip, chip, down && { backgroundColor: colors.fillPressed }]}
            >
              <Icon icon={Sparkles} color={colors.primary} size={15} />
              {models
                ? <Text style={[typography.footnote, styles.chipLabel, { color: colors.text }]} numberOfLines={1}>{modelLabel}</Text>
                : <View style={[styles.modelPlaceholder, { backgroundColor: colors.fillPressed }]} />}
              {!!models?.mode && (
                <>
                  <View style={[styles.modeDot, { backgroundColor: colors.text3 }]} />
                  <Text style={[typography.footnote, styles.chipMode, { color: aiModeColor(models.mode.current, colors) }]} numberOfLines={1}>
                    {aiModeName(models.mode.current)}
                  </Text>
                </>
              )}
              <Icon icon={ChevronDown} color={colors.text3} size={12} />
            </Pressable>
          )}
          {showContext && (
            <View style={[styles.chip, styles.contextChip, chip]}>
              <Icon icon={CONTEXT_ICONS[context.type]} color={colors.primary} size={14} />
              <Text style={[typography.footnote, styles.chipLabel, { color: colors.text }]} numberOfLines={1}>{context.label}</Text>
              <Pressable onPress={() => context.onChange(false)} hitSlop={10} accessibilityLabel={t('移除')} style={({ pressed: down }) => down && styles.pressed}>
                <Icon icon={X} color={colors.text3} size={13} />
              </Pressable>
            </View>
          )}
        </View>
      )}
      <View style={[styles.box, box]}>
        {!editing && (
          <Pressable
            onPress={openAdd}
            disabled={addDisabled}
            accessibilityLabel={t('添加')}
            style={({ pressed: down }) => [styles.add, addDisabled && styles.disabled, down && { backgroundColor: inset ? colors.fillPressed : colors.fill }]}
          >
            <Icon icon={Plus} color={colors.text2} size={22} />
          </Pressable>
        )}
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.text4}
          selectionColor={colors.primary}
          multiline
          style={[inputTypography.body, styles.input, editing && styles.inputEditing, { color: colors.text }]}
        />
        <Pressable
          onPress={running ? onStop : onSend}
          disabled={!running && !canSend}
          hitSlop={6}
          accessibilityLabel={running ? t('停止') : t('发送')}
          style={({ pressed: down }) => [styles.send, sendState, down && { opacity: pressed.primaryOpacity }]}
        >
          {running
            ? <View style={[styles.stopMark, { backgroundColor: colors.surface }]} />
            : <Icon icon={ArrowUp} color={canSend ? '#FFFFFF' : colors.text4} size={18} />}
        </Pressable>
      </View>
    </View>
  );
}

/** 问题上方带的图片（右对齐） */
export function QuestionImages({ images }: { images: string[] }) {
  return (
    <View style={styles.questionImages}>
      {images.map((uri) => <Image key={uri} source={uri} contentFit="cover" style={styles.thumbImage} />)}
    </View>
  );
}

/** 输入框：内边距 6 + 36 高的「+」= 48 */
const BOX_PADDING = 6;
const ADD = 36;
const SEND = 32;
const CHIP = 30;
const THUMB = 52;
const FADE = 24;
const LIGHT_SHADOW = '0 6px 24px rgba(31,35,41,0.08), 0 1px 3px rgba(31,35,41,0.06)';
/** 深色下阴影看不出，换成一圈极细的亮边 */
const DARK_SHADOW = '0 6px 24px rgba(0,0,0,0.4), 0 0 0 1px rgba(255,255,255,0.06)';
const SEND_SHADOW = '0 2px 6px rgba(95,174,69,0.3)';

const styles = StyleSheet.create({
  composer: { gap: spacing.sm },
  fade: { position: 'absolute', left: -spacing.page, right: -spacing.page, top: -FADE, height: FADE },
  chips: { flexDirection: 'row', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, height: CHIP, paddingLeft: 9, paddingRight: 11, borderRadius: CHIP / 2, flexShrink: 0, maxWidth: '60%' },
  contextChip: { flexShrink: 1 },
  chipLabel: { flexShrink: 1 },
  chipMode: { flexShrink: 0 },
  modeDot: { width: 3, height: 3, borderRadius: 1.5 },
  modelPlaceholder: { width: 72, height: 10, borderRadius: 5 },
  box: { flexDirection: 'row', alignItems: 'flex-end', padding: BOX_PADDING, borderRadius: (ADD + BOX_PADDING * 2) / 2 },
  add: { width: ADD, height: ADD, borderRadius: ADD / 2, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: ADD, maxHeight: 120, paddingHorizontal: spacing.xs, paddingTop: 8, paddingBottom: 8, textAlignVertical: 'top' },
  inputEditing: { paddingLeft: spacing.md },
  send: { width: SEND, height: SEND, borderRadius: SEND / 2, margin: (ADD - SEND) / 2, marginLeft: spacing.xs, alignItems: 'center', justifyContent: 'center' },
  stopMark: { width: 10, height: 10, borderRadius: 3 },
  pressed: { opacity: pressed.iconOpacity },
  disabled: { opacity: 0.4 },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingTop: 6 },
  thumb: { width: THUMB, height: THUMB },
  thumbImage: { width: THUMB, height: THUMB, borderRadius: radius.image },
  thumbMask: { ...StyleSheet.absoluteFill, borderRadius: radius.image, alignItems: 'center', justifyContent: 'center' },
  thumbRemove: { position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  questionImages: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing.xs },
  editBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.xs },
  editLabel: { flex: 1 },
});
