import { Linking } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { t } from '../../ui/i18n';
import { openWithSystem } from './fileActions';
import { dialogInfoApi } from './info/api';

export const OPEN_HREF_TEXTS = ['下载中...', '打开失败'] as const;

/**
 * 打开消息里的链接：先交给网页（dootask:// 链接、AI 建议按钮、本站会议链接在 App 里打开），网页不处理的网址用系统打开；
 * 文件分享码指向上传的文件时下载后用系统打开（在线文档网页自己打开单文件页）；网页不可用时网址也直接用系统打开。
 * leave 为结果在网页主页面、原生页要退出才看得到，toast 为成功提示
 */
export async function openHref(href: string): Promise<{ leave: boolean; toast?: string }> {
  const result = await dialogInfoApi.openLink(href).catch((error: unknown) => {
    if (href.startsWith('dootask://')) throw error;
    return { leave: false, external: true, file: null };
  });
  if (result.external) await Linking.openURL(href).catch(() => {});
  if (result.file) {
    const { id, url, name, size } = result.file;
    // 链接没有地方显示进度，先提示一下
    showToast({ message: t('下载中...') });
    await openWithSystem(`file-${id}`, url, name, size).catch(() => {
      throw new Error(t('打开失败'));
    });
  }
  return result;
}
