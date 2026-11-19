import type { ComponentRef, ComponentType, Ref } from 'react';
import { findNodeHandle, Platform, type View, type ViewProps } from 'react-native';
import { requireNativeModule, requireNativeViewManager } from 'expo-modules-core';

/**
 * iOS 底部坞：消息区与输入栏由 UIKit 按 keyboardLayoutGuide 托着跟随键盘（与键盘同一个动画），
 * 面板的托起也在原生做。原生实现在 App 的 modules/keyboard-dock（按名称 DooTaskKeyboardDock 加载）。
 * Android 没有，ChatView 逐帧平移
 */
export interface KeyboardDockHandle {
  /** 面板高度（含底部安全区），0 为收起 */
  setLift: (height: number, animated: boolean) => Promise<void>;
}

type KeyboardDockProps = ViewProps & {
  /** 键盘弹出时坞的底边可以低于键盘顶边多少（输入栏下方的安全区留白） */
  keyboardOffset: number;
  ref?: Ref<KeyboardDockHandle>;
};

interface DockModule {
  measureInWindow: (tag: number) => Promise<Rect | null>;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ios = Platform.OS === 'ios';

export const KeyboardDock: ComponentType<KeyboardDockProps> | null = ios ? requireNativeViewManager('DooTaskKeyboardDock') : null;

/**
 * 坞内居中层（iOS）：坞托起 d 时，内容由原生在同一个动画里下移 d/2，在坞露出的部分里保持居中。
 * 只能放在 KeyboardDock 里面
 */
export const KeyboardDockCenter: ComponentType<ViewProps> | null = ios ? requireNativeViewManager('DooTaskKeyboardDock', 'KeyboardDockCenterView') : null;

const dockModule = ios ? requireNativeModule<DockModule>('DooTaskKeyboardDock') : null;

/**
 * 视图的窗口位置。ChatView 里（消息行、输入栏及其上方的浮层）的视图要用它：
 * iOS 上坞的位移只在原生层，React Native 的 measureInWindow 按布局树算，键盘或面板弹着时差出它们的高度
 */
export function measureInWindow(view: ComponentRef<typeof View>): Promise<Rect> {
  const viaLayout = () => new Promise<Rect>((resolve) => {
    view.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }));
  });
  const tag = dockModule && findNodeHandle(view);
  if (!dockModule || !tag) return viaLayout();
  return dockModule.measureInWindow(tag).then((rect) => rect ?? viaLayout());
}
