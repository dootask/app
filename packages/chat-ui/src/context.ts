import { createContext, useContext, type ComponentRef, type RefObject } from 'react';
import type { TextInput } from 'react-native';

import type { ChatController } from './types';

export type InputInstance = ComponentRef<typeof TextInput>;

export interface ChatContextValue {
  controller: ChatController;
  inputRef: RefObject<InputInstance | null>;
}

export const ChatViewContext = createContext<ChatContextValue | null>(null);

export function useChatContextValue(): ChatContextValue {
  const value = useContext(ChatViewContext);
  if (!value) throw new Error('useChat / ChatInput 只能在 ChatView 内使用');
  return value;
}

/** 输入栏、面板按钮拿到键盘与面板的控制接口 */
export function useChat(): ChatController {
  return useChatContextValue().controller;
}

// 输入框与手势区域靠它关联（iOS 上 KeyboardGestureArea 的 offset 需要）
export const INPUT_NATIVE_ID = 'chat-ui-input';
