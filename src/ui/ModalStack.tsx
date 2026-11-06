import { createContext, Fragment, useEffect, useState, useSyncExternalStore, type ReactElement } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { FullWindowOverlay } from 'react-native-screens';

import { useTranslations } from './i18n';
import { useColors } from './tokens';

/** 对话框与输入弹窗按钮的默认文案 */
const TEXTS = ['确定', '取消'] as const;

interface Layer {
  key: number;
  node: ReactElement;
  /** 正在播放关闭动画（遮罩已换到下一层下面） */
  leaving: boolean;
}

let layers: Layer[] = [];
let nextKey = 0;
const listeners = new Set<() => void>();

function emit(next: Layer[]) {
  layers = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 本层在弹窗栈里的 key（不在栈里为 null）：底部弹窗据此不画自己的遮罩、关闭时调 leaveLayer */
export const LayerContext = createContext<number | null>(null);

/**
 * 对话框与输入弹窗共用的弹窗栈：后弹的盖在先弹的上面，先弹的原样留着（如确认框等结果时又弹输入框）。
 * 遮罩由栈来画，只亮最上层正下方那一个（叠几层都只暗一次），层自己不画遮罩。
 * render 拿到本层的 key：开始关闭时调 leaveLayer(key)，关闭动画结束后调 removeLayer(key)；
 * 系统返回键由各层自己注册（后注册的先响应，即最上层）
 */
export function pushLayer(render: (key: number) => ReactElement) {
  const key = ++nextKey;
  emit([...layers, { key, node: render(key), leaving: false }]);
  return key;
}

/** 本层开始关闭：遮罩立即换到下一层下面，没有下一层时淡出 */
export function leaveLayer(key: number) {
  emit(layers.map((layer) => (layer.key === key ? { ...layer, leaving: true } : layer)));
}

export function removeLayer(key: number) {
  emit(layers.filter((layer) => layer.key !== key));
}

/** 由集成方在根布局挂载一次（在 ToastHost 之前：错误提示盖在弹窗上） */
export function ModalStackHost() {
  useTranslations(TEXTS);
  const current = useSyncExternalStore(subscribe, () => layers);
  if (!current.length) return null;
  const open = current.filter((layer) => !layer.leaving);
  // 遮罩亮在最上面那个没在关的层下面；都在关时最上层的遮罩淡出
  const anchor = (open.at(-1) ?? current.at(-1))!.key;
  // 只有第一层打开、最后一层关闭时淡入淡出，叠层之间换位置是瞬间的
  const fade = open.length === 0 || current.length === 1;
  const content = (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {current.map((layer) => (
        <Fragment key={layer.key}>
          {/*
            每层自带一个遮罩随层一起挂载、只亮其中一个：换层时不新插入视图
            （iOS 上关闭动画中的视图还占着位置，新插入的遮罩会排到下层上面盖住它）
          */}
          <Mask active={layer.key === anchor && open.length > 0} fade={fade} />
          <LayerContext value={layer.key}>{layer.node}</LayerContext>
        </Fragment>
      ))}
    </View>
  );
  return Platform.OS === 'ios' ? <FullWindowOverlay>{content}</FullWindowOverlay> : content;
}

function Mask({ active, fade }: { active: boolean; fade: boolean }) {
  const colors = useColors();
  const [initial] = useState(() => (active && !fade ? 1 : 0));
  const opacity = useSharedValue(initial);
  useEffect(() => {
    const target = active ? 1 : 0;
    opacity.set(fade ? withTiming(target, { duration: active ? 200 : 150 }) : target);
  }, [active, fade, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View
      pointerEvents={active ? 'auto' : 'none'}
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }, style]}
    />
  );
}
