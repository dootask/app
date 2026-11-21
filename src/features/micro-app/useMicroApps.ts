import { useSyncExternalStore } from 'react';

import { microAppsVersion, subscribeMicroApps } from './registry';

/** 打开的应用有变化时重新渲染，返回变化计数（取数据用 registry 的读取方法） */
export function useMicroApps(): number {
  return useSyncExternalStore(subscribeMicroApps, microAppsVersion, microAppsVersion);
}
