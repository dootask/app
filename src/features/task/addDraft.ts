import { router } from 'expo-router';
import { useSyncExternalStore } from 'react';

/**
 * 新建任务的描述（HTML）：新建任务页与描述编辑页（/task-content，id 为 0）之间传递，编辑页保存时写回
 */
let content = '';
const listeners = new Set<() => void>();

export const addDraft = {
  get: () => content,
  set(html: string) {
    content = html;
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function useAddDraftContent(): string {
  return useSyncExternalStore(addDraft.subscribe, addDraft.get);
}

/** 打开新建任务页，content 为描述的初始内容（如消息正文） */
export function openTaskAdd(initial = '') {
  addDraft.set(initial);
  router.push('/task-add');
}
