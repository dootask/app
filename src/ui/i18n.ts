import { useEffect, useSyncExternalStore } from 'react';

import { onShellBoot, shellRequest } from '../features/shared-webview/shellRpc';

/**
 * 原生页文案翻译：原文（简体中文）与网页端共用同一份词表（language/original-web.txt），由网页按当前语言翻译后回给原生。
 * 页面声明用到的原文并在挂载时调用 useTranslations 取译文；未取到前显示原文。
 * 动态值用 (*) 占位：t('(*)月(*)日', 3, 8)；带上下文前缀的原文（'[weekday].一'）未取到译文时去掉前缀显示
 */

const table = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;

export function t(text: string, ...args: (string | number)[]): string {
  let index = 0;
  return (table.get(text) ?? text.replace(/^\[[a-z_]+\]\./, '')).replace(/\(\*\)/g, (match) => (index < args.length ? String(args[index++]) : match));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 取一组原文的译文；返回值随译文更新变化，用于触发重新渲染 */
export function useTranslations(texts: readonly string[]): number {
  useEffect(() => {
    const load = () => {
      shellRequest<string[]>('i18n.translate', { texts })
        .then((result) => {
          texts.forEach((text, i) => table.set(text, result[i] ?? text));
          version += 1;
          listeners.forEach((listener) => listener());
        })
        // 网页不可用时保留原文
        .catch(() => {});
    };
    load();
    // 启动时就挂载的（如根部弹窗栈）早于网页就绪，网页启动（含重载、换语言）后再取一次
    return onShellBoot(load);
  }, [texts]);
  return useSyncExternalStore(subscribe, () => version);
}
