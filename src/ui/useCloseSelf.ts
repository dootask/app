import { useNavigation, useRoute } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

/**
 * 只关闭本页：本页被别的页面盖住时也只移除本页
 * goBack() 不带 target 时会忽略来源、直接关最上层，所以显式指向本页所在的栈
 */
export function useCloseSelf() {
  const navigation = useNavigation();
  const route = useRoute();
  return useCallback(() => {
    navigation.dispatch({ type: 'POP', payload: { count: 1 }, source: route.key, target: navigation.getState()?.key });
  }, [navigation, route.key]);
}

/**
 * 弹窗页关闭：被盖住时（如上面已推开会议页）等回到最上层再关
 * iOS 上面的全屏模态由本页呈现，先移除本页会闪退
 */
export function useCloseSelfWhenFocused() {
  const navigation = useNavigation();
  const closeSelf = useCloseSelf();
  const pending = useRef(false);
  useEffect(() => navigation.addListener('focus', () => {
    if (pending.current) closeSelf();
  }), [navigation, closeSelf]);
  return useCallback(() => {
    if (navigation.isFocused()) closeSelf();
    else pending.current = true;
  }, [navigation, closeSelf]);
}
