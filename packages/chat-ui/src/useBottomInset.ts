import { useCallback, useMemo, useRef, useState } from 'react';
import { KeyboardController, useKeyboardHandler } from 'react-native-keyboard-controller';
import { Easing, runOnJS, useSharedValue, withTiming } from 'react-native-reanimated';

import type { InputInstance } from './context';
import type { ChatController } from './types';

/**
 * 底部高度：键盘与面板共用。
 *
 * 底部占用 = max(键盘高度, 面板高度)，输入栏和列表都只看这一个值。
 * - 键盘 → 面板：先把面板高度置为当前键盘高度（键盘还在，max 不变）再收键盘，
 *   之后键盘下落、面板不动，max 恒定，列表与输入栏不动。
 *   不在键盘 onStart 里按标志切换：JS 写的共享值可能晚于键盘事件到达 UI 线程，标志读不到时面板就不出现。
 * - 面板 → 键盘：键盘升起期间面板保持，键盘到位（onEnd）后面板归零；键盘比面板矮时面板动画收到键盘高度。
 * - 无键盘时开关面板：面板高度做动画。
 * 其余切换都在 UI 线程的键盘事件里完成，不依赖 React 提交与键盘事件凑在同一帧。
 */

// 上次键盘高度，进入下一个会话时面板直接沿用（应用级的界面度量，不属于某个页面）
let rememberedKeyboardHeight = 0;

const PANEL_TIMING = { duration: 250, easing: Easing.bezier(0.2, 0.8, 0.2, 1) };

export function useBottomInset(defaultPanelHeight: number) {
  const keyboard = useSharedValue(0);
  const panel = useSharedValue(0);
  // 键盘目标状态是否为弹出（动画开始时即更新）
  const keyboardShown = useSharedValue(false);
  // 手指正拖着键盘（下拉收键盘）。此期间列表锁住滚动，内容只随整体位移跟手：
  // 列表滚动按手指在列表自身坐标里的位移计算，而列表又在随键盘平移，两者不在同一时刻生效，
  // 掉帧时内容会先冲过手指再被拉回（实测单帧回跳 78dp）
  const keyboardDragging = useSharedValue(false);
  const inputRef = useRef<InputInstance>(null);
  const [panelHeight, setPanelHeight] = useState(rememberedKeyboardHeight || defaultPanelHeight);
  const [activePanel, setActivePanel] = useState<string | null>(null);
  // 停稳后的底部占用，供不需要逐帧跟随的布局使用（列表最顶端的留白）
  const [settledBottom, setSettledBottom] = useState(0);

  const onKeyboardShown = useCallback((height: number) => {
    rememberedKeyboardHeight = height;
    setPanelHeight(height);
    setSettledBottom(height);
  }, []);

  const onPanelClosed = useCallback(() => {
    setActivePanel(null);
    setSettledBottom(0);
  }, []);

  useKeyboardHandler({
    onStart: (e) => {
      'worklet';
      keyboardShown.value = e.height > 0;
    },
    onMove: (e) => {
      'worklet';
      keyboard.value = e.height;
    },
    onInteractive: (e) => {
      'worklet';
      keyboardDragging.value = true;
      keyboard.value = e.height;
    },
    onEnd: (e) => {
      'worklet';
      keyboardDragging.value = false;
      keyboard.value = e.height;
      if (e.height > 0) {
        if (panel.value > 0) panel.value = panel.value > e.height ? withTiming(0, PANEL_TIMING) : 0;
        runOnJS(onKeyboardShown)(e.height);
        runOnJS(setActivePanel)(null);
      } else if (panel.value === 0) {
        runOnJS(setSettledBottom)(0);
      }
    },
  }, []);

  const closePanel = useCallback(() => {
    panel.set(withTiming(0, PANEL_TIMING, (finished) => {
      if (finished) runOnJS(onPanelClosed)();
    }));
  }, [panel, onPanelClosed]);

  const focusInput = useCallback(() => {
    const input = inputRef.current;
    // 系统返回键收起键盘后输入框仍是聚焦状态，再 focus 不会弹出键盘，先失焦
    if (input?.isFocused() && !keyboardShown.get()) input.blur();
    input?.focus();
  }, [keyboardShown]);

  const togglePanel = useCallback((name: string) => {
    if (activePanel === name) {
      focusInput();
      return;
    }
    setActivePanel(name);
    setSettledBottom(panelHeight);
    if (keyboardShown.get()) {
      panel.set(keyboard.get());
      void KeyboardController.dismiss();
    } else {
      panel.set(withTiming(panelHeight, PANEL_TIMING));
    }
  }, [activePanel, panelHeight, focusInput, keyboardShown, keyboard, panel]);

  const dismiss = useCallback(() => {
    if (keyboardShown.get()) {
      void KeyboardController.dismiss();
      return true;
    }
    if (activePanel) {
      closePanel();
      return true;
    }
    return false;
  }, [keyboardShown, activePanel, closePanel]);

  const controller = useMemo<ChatController>(
    () => ({ activePanel, togglePanel, closePanel, focusInput, dismiss }),
    [activePanel, togglePanel, closePanel, focusInput, dismiss],
  );

  return { keyboard, keyboardDragging, panel, panelHeight, settledBottom, inputRef, controller };
}
