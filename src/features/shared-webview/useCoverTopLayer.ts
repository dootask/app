import { useNavigation } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { coverTopLayer } from './coordinator';

// expo-router 的 useNavigation 类型不含原生栈事件，这里只声明用到的两个
interface StackEvents {
  addListener(type: 'transitionStart' | 'transitionEnd', listener: (event: { data: { closing: boolean } }) => void): () => void;
  addListener(type: 'beforeRemove', listener: () => void): () => void;
}

// iOS 下层页面在入场动画结束后就移出窗口，要趁动画开始时还在窗口内截图搬走；Android 等动画结束再搬
const COVER_EVENT = Platform.OS === 'ios' ? 'transitionStart' : 'transitionEnd';

/**
 * 原生页用：入场时让 WebView 停到 park，出场前放回 H5 层（见 coverTopLayer）
 */
export function useCoverTopLayer(): void {
  const navigation = useNavigation();
  // 入场动画已结束过：effect 重跑（如开发时热更新）不会再有入场事件，要立即重新盖上，否则 WebView 留在被盖住的层里冻结
  const entered = useRef(false);
  useEffect(() => {
    let release: (() => void) | null = entered.current ? coverTopLayer() : null;
    const uncover = () => {
      release?.();
      release = null;
    };
    const stack = navigation as unknown as StackEvents;
    const offCover = stack.addListener(COVER_EVENT, ({ data }) => {
      if (data.closing || release) return;
      entered.current = true;
      release = coverTopLayer();
    });
    const offRemove = stack.addListener('beforeRemove', uncover);
    return () => {
      offCover();
      offRemove();
      uncover();
    };
  }, [navigation]);
}
