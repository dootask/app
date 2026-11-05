import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import { ActivityIndicator, BackHandler, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, type KeyboardTypeOptions } from 'react-native';
import Animated, { FadeIn, FadeOut, Keyframe } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';

import { showToast } from '../bridge/modules/eeui/ToastHost';
import { t, useTranslations } from './i18n';
import { inputTypography, pressed, useColors } from './tokens';

export const INPUT_MODAL_TEXTS = ['确定', '取消'] as const;

export interface InputModalOptions {
  title: string;
  value?: string;
  placeholder?: string;
  /** 默认「确定」 */
  okText?: string;
  /** 默认「取消」 */
  cancelText?: string;
  /** 确定按钮的颜色，默认主色 */
  okTone?: 'primary' | 'warning' | 'danger';
  /** 多行输入（3–6 行自动增高），回车换行；单行时回车即确定 */
  multiline?: boolean;
  maxLength?: number;
  /** 单行时的键盘类型（如只填数字） */
  keyboardType?: KeyboardTypeOptions;
  /**
   * 点确定，按钮转圈直到结果回来：resolve 关闭弹窗；reject 留着弹窗继续改，
   * 带错误信息时提示出来（校验不通过就 reject(new Error('请输入…'))）
   */
  onOk: (value: string) => Promise<unknown>;
  /** 点取消或系统返回键关闭 */
  onCancel?: () => void;
}

/** 关闭时先淡出再卸载 */
const CLOSE_DURATION = 150;

interface Entry {
  /** 每弹一次换一个，重新挂载（输入内容随之重置） */
  key: number;
  options: InputModalOptions;
  /** 关掉后留一会儿给淡出动画，再撤掉全屏层 */
  open: boolean;
  /** 点了确定、等结果 */
  loading: boolean;
}

let entry: Entry | null = null;
let nextKey = 0;
let removeTimer: ReturnType<typeof setTimeout> | undefined;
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
 * 输入弹窗（网页 $A.modalInput 经桥接也走这里），样式与网页一致：顶部居中卡片、标题、输入框、右下角取消与确定。
 * 同时只有一个，再弹新的会取消旧的
 */
export function showInputModal(options: InputModalOptions) {
  if (entry?.open) entry.options.onCancel?.();
  clearTimeout(removeTimer);
  update({ key: ++nextKey, options, open: true, loading: false });
}

function close() {
  if (!entry?.open) return;
  Keyboard.dismiss();
  update({ ...entry, open: false, loading: false });
  removeTimer = setTimeout(() => update(null), CLOSE_DURATION);
}

function cancel() {
  if (!entry?.open || entry.loading) return;
  const { options } = entry;
  close();
  options.onCancel?.();
}

function submit(value: string) {
  if (!entry?.open || entry.loading) return;
  const { key, options } = entry;
  update({ ...entry, loading: true });
  options.onOk(value).then(() => {
    if (entry?.key === key) close();
  }, (error: unknown) => {
    if (entry?.key === key && entry.open) update({ ...entry, loading: false });
    const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
    if (message) showToast({ message, type: 'error' });
  });
}

/** 由集成方在根布局的 Stack 后挂载一次（在 ToastHost 之前，错误提示要盖在弹窗上） */
export function InputModalHost() {
  useTranslations(INPUT_MODAL_TEXTS);
  const current = useSyncExternalStore(subscribe, () => entry);
  const open = !!current?.open;

  // 系统返回键等同取消
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      cancel();
      return true;
    });
    return () => sub.remove();
  }, [open]);

  if (!current) return null;
  const layer = (
    <View style={StyleSheet.absoluteFill} pointerEvents={open ? 'auto' : 'none'}>
      {open && <InputModal key={current.key} options={current.options} loading={current.loading} />}
    </View>
  );
  return Platform.OS === 'ios' ? <FullWindowOverlay>{layer}</FullWindowOverlay> : layer;
}

const cardEntering = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.9 }] },
  100: { opacity: 1, transform: [{ scale: 1 }] },
}).duration(200);
const cardExiting = new Keyframe({
  0: { opacity: 1, transform: [{ scale: 1 }] },
  100: { opacity: 0, transform: [{ scale: 0.9 }] },
}).duration(CLOSE_DURATION);

function InputModal({ options, loading }: { options: InputModalOptions; loading: boolean }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [value, setValue] = useState(options.value ?? '');
  const [focused, setFocused] = useState(false);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const ok = () => submit(value);

  const okColor = options.okTone === 'danger' ? colors.danger : options.okTone === 'warning' ? colors.warning : colors.primary;
  const multiline = !!options.multiline;

  return (
    <>
      <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(CLOSE_DURATION)} style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]}>
        {/* 同网页：点遮罩不关闭，只收起键盘 */}
        <Pressable style={StyleSheet.absoluteFill} onPress={Keyboard.dismiss} accessible={false} />
      </Animated.View>
      <Animated.View entering={cardEntering} exiting={cardExiting} style={[styles.card, { top: insets.top + CARD_TOP, backgroundColor: colors.surface }]}>
        <Text style={[styles.title, { color: colors.text }]}>{options.title}</Text>
        {/* 边框画在外层、输入框按自身高度居中：iOS 单行输入框直接定高时中文占位文字偏下 */}
        <Pressable
          onPress={() => input.current?.focus()}
          accessible={false}
          style={[styles.field, multiline && styles.textareaField, { borderColor: focused ? colors.primary : colors.text4 }]}
        >
          <TextInput
            ref={input}
            autoFocus
            value={value}
            onChangeText={setValue}
            placeholder={options.placeholder}
            placeholderTextColor={colors.text4}
            maxLength={options.maxLength}
            keyboardType={multiline ? undefined : options.keyboardType}
            multiline={multiline}
            textAlignVertical={multiline ? 'top' : 'center'}
            returnKeyType={multiline ? 'default' : 'done'}
            submitBehavior={multiline ? 'newline' : 'submit'}
            onSubmitEditing={multiline ? undefined : ok}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            editable={!loading}
            selectionColor={colors.primary}
            style={[styles.input, multiline && styles.textarea, { color: colors.text }]}
          />
        </Pressable>
        <View style={styles.footer}>
          <Pressable onPress={cancel} style={({ pressed: down }) => [styles.button, down && { backgroundColor: colors.fill }]}>
            <Text style={[styles.buttonText, { color: colors.text2 }]}>{options.cancelText || t('取消')}</Text>
          </Pressable>
          <Pressable onPress={ok} style={({ pressed: down }) => [styles.button, { backgroundColor: okColor }, (down || loading) && { opacity: pressed.primaryOpacity }]}>
            {loading && <ActivityIndicator size="small" color="#FFFFFF" style={styles.spinner} />}
            <Text style={[styles.buttonText, styles.okText]}>{options.okText || t('确定')}</Text>
          </Pressable>
        </View>
      </Animated.View>
    </>
  );
}

// 尺寸照网页（iView Modal.confirm 加项目样式）：距顶 60、两侧留 10、最宽 416、圆角 18
const CARD_TOP = 60;
const LINE = 20;

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    left: 10,
    right: 10,
    maxWidth: 416,
    alignSelf: 'center',
    borderRadius: 18,
    paddingTop: 22,
    paddingHorizontal: 32,
    paddingBottom: 22,
    shadowColor: '#000000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '500', marginBottom: 20 },
  // 同网页：高 32、圆角 4、左右 7
  field: {
    height: 32,
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderRadius: 4,
    paddingHorizontal: 7,
  },
  textareaField: { height: undefined, paddingVertical: 5 },
  input: { ...inputTypography.subhead, padding: 0 },
  textarea: { minHeight: LINE * 3, maxHeight: LINE * 6, lineHeight: LINE },
  footer: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 20 },
  button: { height: 32, borderRadius: 4, paddingHorizontal: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 14 },
  okText: { color: '#FFFFFF' },
  spinner: { marginRight: 6, transform: [{ scale: 0.8 }] },
});
