import { Check, Info, TriangleAlert, X, type LucideIcon } from 'lucide-react-native';
import { useEffect, useSyncExternalStore } from 'react';
import { ActivityIndicator, BackHandler, Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View, Pressable } from 'react-native';
import Animated, { FadeIn, FadeOut, Keyframe } from 'react-native-reanimated';
import { FullWindowOverlay } from 'react-native-screens';

import { showToast } from '../bridge/modules/eeui/ToastHost';
import { Icon } from './Icon';
import { t, useTranslations } from './i18n';
import { pressed, radius, useColors, type Colors } from './tokens';

export const DIALOG_TEXTS = ['确定', '取消'] as const;

export type DialogIcon = 'error' | 'warning' | 'success' | 'info';

export interface DialogButton {
  text: string;
  /**
   * default：主操作（绿色）；destructive：危险操作（红色）；warning：需要留意的操作（橙色）；
   * cancel：取消（灰色，系统返回键按它）；secondary：灰色的非取消操作（如「保留两者」）
   */
  style?: 'default' | 'destructive' | 'warning' | 'cancel' | 'secondary';
  /**
   * 返回 Promise 时按钮转圈、其他按钮变灰：resolve 关闭；reject 留着对话框，带错误信息时提示出来。
   * 不返回 Promise 时直接关闭
   */
  onPress?: () => unknown;
}

export interface DialogOptions {
  title?: string;
  /** 只认换行 <br> 与加粗 <b>/<strong>（不带属性），其余原样显示，与网页 $A.modalXXX 规则一致 */
  message?: string;
  /** 标题上方的类型图标 */
  icon?: DialogIcon;
  /** 不给时只有一个「确定」 */
  buttons?: DialogButton[];
}

/** 关闭时先淡出再卸载、再弹排队的下一个 */
const CLOSE_DURATION = 150;
/** 结果在这之内回来就不显示转圈（网页确认框的确定都要等网页回结果，多数立刻就回） */
const SPIN_DELAY = 150;
const WIDTH = 300;
const SIDE_GAP = 24;
const PADDING_X = 20;
const BUTTON_GAP = 10;
const BUTTON_FONT = 16;

interface Entry {
  key: number;
  options: DialogOptions;
  open: boolean;
  /** 正在等结果的按钮（等待期间按钮都不可点） */
  loading: number | null;
  /** 等了超过 SPIN_DELAY：按钮转圈、其他按钮变灰 */
  spinning: boolean;
}

let entry: Entry | null = null;
const queue: Entry[] = [];
let nextKey = 0;
const listeners = new Set<() => void>();

function update(next: Entry | null) {
  entry = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * 居中对话框（docs/native-ui-spec.md §5）：确认、提示、错误等，点遮罩不关闭，系统返回键按「取消」（只有一个按钮时按它）。
 * 同时弹多个时排队，前一个关掉再弹下一个；网页的 $A.modalXXX 经桥接也走这里
 */
export function showDialog(options: DialogOptions) {
  const next: Entry = { key: ++nextKey, options, open: true, loading: null, spinning: false };
  if (entry) queue.push(next);
  else update(next);
}

/** 确认对话框：点确定 resolve，点取消（或返回键）reject（错误信息为空，调用方据此不提示） */
export function confirmDialog({ title, message, okText, destructive }: { title?: string; message?: string; okText?: string; destructive?: boolean }): Promise<void> {
  return new Promise((resolve, reject) => {
    showDialog({
      title,
      message,
      buttons: [
        { text: t('取消'), style: 'cancel', onPress: () => reject(new Error('')) },
        { text: okText ?? t('确定'), style: destructive ? 'destructive' : 'default', onPress: () => resolve() },
      ],
    });
  });
}

function close() {
  if (!entry?.open) return;
  update({ ...entry, open: false, loading: null, spinning: false });
  setTimeout(() => update(queue.shift() ?? null), CLOSE_DURATION);
}

function press(index: number) {
  if (!entry?.open || entry.loading !== null) return;
  const { key } = entry;
  const button = entry.options.buttons?.[index];
  const result = button?.onPress?.();
  if (!(result instanceof Promise)) {
    close();
    return;
  }
  update({ ...entry, loading: index });
  const timer = setTimeout(() => {
    if (entry?.key === key && entry.loading === index) update({ ...entry, spinning: true });
  }, SPIN_DELAY);
  result.finally(() => clearTimeout(timer)).then(() => {
    if (entry?.key === key) close();
  }, (error: unknown) => {
    if (entry?.key === key && entry.open) update({ ...entry, loading: null, spinning: false });
    const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
    if (message) showToast({ message, type: 'error' });
  });
}

/** 系统返回键：按「取消」，只有一个按钮时按它；都不是时不响应 */
function back() {
  const buttons = entry?.options.buttons;
  if (!buttons?.length) {
    close();
    return;
  }
  const index = buttons.length === 1 ? 0 : buttons.findIndex((button) => button.style === 'cancel');
  if (index >= 0) press(index);
}

/** 由集成方在根布局挂载一次（在底部弹窗之后、ToastHost 之前：盖在弹窗上，错误提示又盖在它上面） */
export function DialogHost() {
  useTranslations(DIALOG_TEXTS);
  const current = useSyncExternalStore(subscribe, () => entry);
  const open = !!current?.open;

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [open]);

  if (!current) return null;
  const layer = (
    <View style={StyleSheet.absoluteFill} pointerEvents={open ? 'auto' : 'none'}>
      {open && <Dialog key={current.key} options={current.options} loading={current.spinning ? current.loading : null} busy={current.loading !== null} />}
    </View>
  );
  return Platform.OS === 'ios' ? <FullWindowOverlay>{layer}</FullWindowOverlay> : layer;
}

const cardEntering = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 1.08 }] },
  100: { opacity: 1, transform: [{ scale: 1 }] },
}).duration(200);
const cardExiting = new Keyframe({
  0: { opacity: 1, transform: [{ scale: 1 }] },
  100: { opacity: 0, transform: [{ scale: 0.96 }] },
}).duration(CLOSE_DURATION);

const BUTTON_TONES: Record<NonNullable<DialogButton['style']>, (colors: Colors) => string> = {
  default: (colors) => colors.primary,
  destructive: (colors) => colors.danger,
  warning: (colors) => colors.warning,
  cancel: (colors) => colors.fillButton,
  secondary: (colors) => colors.fillButton,
};

const ICONS: Record<DialogIcon, { icon: LucideIcon; color: (colors: Colors) => string }> = {
  error: { icon: X, color: (colors) => colors.danger },
  warning: { icon: TriangleAlert, color: (colors) => colors.warning },
  success: { icon: Check, color: (colors) => colors.primary },
  info: { icon: Info, color: (colors) => colors.link },
};

/** 按正文规则拆出加粗片段：<br> 换成换行，<b>/<strong> 包住的加粗 */
function MessageText({ message }: { message: string }) {
  const parts = message.replace(/<br\s*\/?>/gi, '\n').split(/<(b|strong)>([\s\S]*?)<\/\1>/i);
  return parts.map((part, index) => {
    if (index % 3 === 1) return null;
    return index % 3 === 2 ? <Text key={index} style={styles.bold}>{part}</Text> : part;
  });
}

/** 估算按钮文字宽度（中日韩字符按一个字号，其余按 0.6 个），放不下一行时按钮改为竖排 */
function textWidth(text: string) {
  let width = 0;
  for (const char of text) width += (char.codePointAt(0) ?? 0) >= 0x2e80 ? 1 : 0.6;
  return width * BUTTON_FONT;
}

function Dialog({ options, loading, busy }: { options: DialogOptions; loading: number | null; busy: boolean }) {
  const colors = useColors();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const width = Math.min(WIDTH, screenWidth - SIDE_GAP * 2);
  const buttons = options.buttons?.length ? options.buttons : [{ text: t('确定') }];

  // 超过两个按钮或文字放不下时竖排：操作在上、取消在最下；横排时取消在左
  const half = (width - PADDING_X * 2 - BUTTON_GAP) / 2;
  const vertical = buttons.length > 2 || (buttons.length === 2 && buttons.some((button) => textWidth(button.text) + 32 > half));
  const indexed = buttons.map((button, index) => ({ button, index }));
  const cancels = indexed.filter(({ button }) => button.style === 'cancel');
  const actions = indexed.filter(({ button }) => button.style !== 'cancel');
  const ordered = vertical ? [...actions, ...cancels] : [...cancels, ...actions];

  const icon = options.icon && ICONS[options.icon];
  const iconColor = icon?.color(colors);
  const hasTitle = !!options.title;

  return (
    <>
      <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(CLOSE_DURATION)} style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]} />
      <View style={styles.center} pointerEvents="box-none">
        <Animated.View entering={cardEntering} exiting={cardExiting} style={[styles.card, { width, backgroundColor: colors.surface }]}>
          {icon && iconColor && (
            <View style={[styles.icon, { backgroundColor: `${iconColor}1F` }]}>
              <Icon icon={icon.icon} color={iconColor} size={24} />
            </View>
          )}
          {hasTitle && <Text style={[styles.title, { color: colors.text }]}>{options.title}</Text>}
          {!!options.message && (
            <ScrollView style={{ maxHeight: screenHeight * 0.45 }} contentContainerStyle={hasTitle && styles.messageBox} bounces={false}>
              <Text style={[hasTitle ? styles.message : styles.messageOnly, { color: hasTitle ? colors.text2 : colors.text }]}><MessageText message={options.message} /></Text>
            </ScrollView>
          )}
          <View style={[styles.buttons, vertical && styles.buttonsVertical]}>
            {ordered.map(({ button, index }) => {
              const tone = BUTTON_TONES[button.style ?? 'default'](colors);
              const textColor = tone === colors.fillButton ? colors.text : '#FFFFFF';
              const busy = loading === index;
              return (
                <Pressable
                  key={index}
                  onPress={() => press(index)}
                  disabled={busy}
                  style={({ pressed: down }) => [
                    styles.button,
                    !vertical && styles.buttonFlex,
                    { backgroundColor: tone },
                    down && { opacity: pressed.primaryOpacity },
                    loading !== null && !busy && styles.dimmed,
                  ]}
                >
                  {busy && <ActivityIndicator size="small" color={textColor} />}
                  <Text style={[styles.buttonText, { color: textColor }]} numberOfLines={1}>{button.text}</Text>
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  card: {
    borderRadius: radius.dialog,
    paddingTop: 24,
    paddingHorizontal: PADDING_X,
    paddingBottom: 20,
    shadowColor: '#000000',
    shadowOpacity: 0.2,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 14 },
    elevation: 12,
  },
  icon: { alignSelf: 'center', width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  title: { fontSize: 17, lineHeight: 23, fontWeight: '600', textAlign: 'center' },
  messageBox: { paddingTop: 6 },
  message: { fontSize: 14.5, lineHeight: 22, textAlign: 'center' },
  // 没有标题时正文就是主体，字号与颜色同标题一档
  messageOnly: { fontSize: 16, lineHeight: 23, textAlign: 'center' },
  bold: { fontWeight: '600' },
  buttons: { flexDirection: 'row', gap: BUTTON_GAP, marginTop: 22 },
  buttonsVertical: { flexDirection: 'column', gap: 8 },
  button: { height: 48, borderRadius: 24, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  buttonFlex: { flex: 1 },
  buttonText: { fontSize: BUTTON_FONT, fontWeight: '600', flexShrink: 1 },
  dimmed: { opacity: 0.4 },
});
