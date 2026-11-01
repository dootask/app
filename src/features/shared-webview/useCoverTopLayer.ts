import { useNavigation } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { coverTopLayer } from './coordinator';

// expo-router 的 useNavigation 类型不含原生栈事件，这里只声明用到的两个
interface StackEvents {
  addListener(type: 'transitionEnd', listener: (event: { data: { closing: boolean } }) => void): () => void;
  addListener(type: 'beforeRemove', listener: () => void): () => void;
}

/**
 * 原生页用：入场动画结束后让 WebView 停到 park，出场前放回 H5 层（仅 Android，见 coverTopLayer）
 */
export function useCoverTopLayer(): void {
  const navigation = useNavigation();
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let release: (() => void) | null = null;
    const uncover = () => {
      release?.();
      release = null;
    };
    const stack = navigation as unknown as StackEvents;
    const offEnd = stack.addListener('transitionEnd', ({ data }) => {
      if (!data.closing && !release) release = coverTopLayer();
    });
    const offRemove = stack.addListener('beforeRemove', uncover);
    return () => {
      offEnd();
      offRemove();
      uncover();
    };
  }, [navigation]);
}
