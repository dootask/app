import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { showActionSheet } from '../../../ui/ActionSheet';
import { t, useTranslations } from '../../../ui/i18n';
import { openMediaPreview } from '../../media';
import { MSG_FILE_TEXTS, msgFileMenu, openMsgFile } from '../info/msgFile';
import { galleryOf } from './gallery';
import { openLocation } from './openLocation';
import type { RichHandlers } from './RichText';
import type { AiBody, MsgBody } from './types';
import { useRunPress } from './useRunPress';
import { toggleVoice } from './voice';

export interface ReadonlyMsg {
  id: number;
  body: Exclude<MsgBody, AiBody>;
}

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * 只读消息列表（合并转发详情、任务讨论）的点按，没有长按消息菜单：
 * 点气泡打开内容（图片、视频预览，文件在线预览，语音播放，位置地图，长文全文，合并转发详情），
 * 正文里的链接、@、图片照常可点，长按文件弹出在线预览、分享。
 * msgs 按时间先后，图片预览只在这些消息之间左右切换
 */
export function useReadonlyMsgPress(msgs: readonly ReadonlyMsg[], language: string) {
  useTranslations(MSG_FILE_TEXTS);
  const onPressRun = useRunPress();

  const openGallery = (url: string) => {
    const paths = galleryOf([...msgs].reverse());
    openMediaPreview({ kind: 'pictures', paths, position: Math.max(0, paths.indexOf(url)), language });
  };

  const handlers: RichHandlers = {
    onPressRun,
    onPressImage: (block) => {
      if (block.url) openGallery(block.url);
    },
  };

  const open = (msg: ReadonlyMsg) => {
    const { body } = msg;
    switch (body.kind) {
      case 'rich': if (body.long) router.push({ pathname: '/dialog-long', params: { id: msg.id } }); break;
      case 'image': openGallery(body.url); break;
      case 'video': openMediaPreview({ kind: 'video', path: body.url, language }); break;
      case 'file': openMsgFile({ id: msg.id, name: body.name, size: body.size }); break;
      case 'record': toggleVoice(body.url); break;
      case 'location': openLocation(body).catch(failed); break;
      case 'mergeForward': router.push({ pathname: '/dialog-merge', params: { id: msg.id, title: body.title } }); break;
    }
  };

  /** 长按：只有文件有菜单，其余不响应 */
  const longPress = (msg: ReadonlyMsg) => {
    const { body } = msg;
    if (body.kind !== 'file') return undefined;
    return () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      showActionSheet({ groups: [msgFileMenu({ id: msg.id, name: body.name, size: body.size })] });
    };
  };

  return { handlers, open, longPress };
}
