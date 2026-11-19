import { Eye, Share2 } from 'lucide-react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { t } from '../../../ui/i18n';
import type { MenuItem } from '../../../ui/ActionSheet';
import { cancelDownload, isAbort, openWithSystem, shareFile } from '../fileActions';
import { dialogInfoApi as api } from './api';

/**
 * 不在会话页里的文件消息（合并转发、聊天内容）：点了下载后用系统打开，长按在线预览或分享
 * 缓存与进度按消息 ID，与会话页同一条消息共用
 */

export const MSG_FILE_TEXTS = ['在线预览', '分享', '打开失败', '操作失败'] as const;

export interface MsgFile {
  id: number;
  name: string;
  size: number;
}

/** 下载后用系统打开；下载中再点是取消 */
export function openMsgFile(file: MsgFile) {
  if (cancelDownload(file.id)) return;
  api.fileUrl(file.id)
    .then(({ url }) => openWithSystem(file.id, url, file.name, file.size))
    .catch((error: unknown) => !isAbort(error) && showToast({ message: t('打开失败'), type: 'error' }));
}

/** 长按菜单：系统里没有能打开的应用时，网页的文件详情页可以在线预览；分享的进度显示在文件上 */
export function msgFileMenu(file: MsgFile): MenuItem[] {
  const failed = (error: unknown) => {
    if (!isAbort(error)) showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
  };
  return [
    { key: 'view', label: t('在线预览'), icon: Eye, onPress: () => api.openFile(file).catch(failed) },
    {
      key: 'share',
      label: t('分享'),
      icon: Share2,
      onPress: () => api.fileUrl(file.id).then(({ url }) => shareFile(file.id, url, file.name, file.size)).catch(failed),
    },
  ];
}
