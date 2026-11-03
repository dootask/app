import { useCallback, useEffect, useRef, type ComponentRef } from 'react';
import type { LayoutChangeEvent, LayoutRectangle, NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native';

/**
 * 横向滚动的标签条：选中项被挡住一部分时滚到完整露出，两侧留 margin（与内容左右留白一致，滚不出头）。
 * 返回的属性分别交给 ScrollView 与各个标签
 */
export function useRevealSelected<K extends string>(selected: K, margin: number) {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const items = useRef(new Map<K, LayoutRectangle>());
  const view = useRef({ offset: 0, width: 0 });

  const reveal = useCallback((key: K) => {
    const item = items.current.get(key);
    const { offset, width } = view.current;
    if (!item || !width) return;
    const left = item.x - margin;
    const right = item.x + item.width + margin - width;
    const target = left < offset ? left : right > offset ? right : offset;
    if (target !== offset) ref.current?.scrollTo({ x: Math.max(0, target), animated: true });
  }, [margin]);

  useEffect(() => reveal(selected), [selected, reveal]);

  return {
    scrollProps: {
      ref,
      scrollEventThrottle: 16,
      onLayout: (e: LayoutChangeEvent) => {
        view.current.width = e.nativeEvent.layout.width;
      },
      onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        view.current.offset = e.nativeEvent.contentOffset.x;
      },
    },
    /** 标签的 onLayout；打开时已选中的标签量好位置就露出 */
    itemLayout: (key: K) => (e: LayoutChangeEvent) => {
      items.current.set(key, e.nativeEvent.layout);
      if (key === selected) reveal(key);
    },
  };
}
