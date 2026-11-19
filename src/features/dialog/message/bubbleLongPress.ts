import { createContext } from 'react';

/** 长按时按到的东西：link 为按在链接上 */
export interface PressTarget {
  link?: string;
}

/**
 * 气泡的长按，给气泡里自己接住了长按的可点文字（链接、@ 等）转交，由 BubbleFrame 提供；
 * 不在气泡里（如菜单里浮起的那条、阅读页）为 null
 */
export const BubbleLongPress = createContext<((target: PressTarget) => void) | null>(null);
