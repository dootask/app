import { Linking } from 'react-native';

import { dialogInfoApi } from './info/api';

/**
 * 打开消息里的链接：先交给网页（dootask:// 链接、AI 建议按钮、本站会议链接在 App 里打开），网页不处理的网址用系统打开；
 * 网页不可用时网址也直接用系统打开。leave 为结果在网页主页面、原生页要退出才看得到，toast 为成功提示
 */
export async function openHref(href: string): Promise<{ leave: boolean; toast?: string }> {
  const result = await dialogInfoApi.openLink(href).catch((error: unknown) => {
    if (href.startsWith('dootask://')) throw error;
    return { leave: false, external: true };
  });
  if (result.external) await Linking.openURL(href).catch(() => {});
  return result;
}
