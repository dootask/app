import { router, useNavigation } from 'expo-router';
import { useCallback } from 'react';

import { isWebOpenedPage } from './coordinator';

/**
 * 原生页用：退回下面的 H5 层。网页打开的原生页可能叠了几层（会话里又开会话），
 * 结果在网页上展示时（如弹出新建任务）要一次全部弹出才看得到
 */
export function useBackToWeb(): () => void {
  const navigation = useNavigation();
  return useCallback(() => {
    const routes = navigation.getState()?.routes ?? [];
    let count = 0;
    while (count < routes.length - 1 && isWebOpenedPage(routes[routes.length - 1 - count].name)) count++;
    router.dismiss(Math.max(count, 1));
  }, [navigation]);
}
