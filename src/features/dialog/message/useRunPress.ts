import { router } from 'expo-router';
import { useCallback } from 'react';
import { Linking } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { t } from '../../../ui/i18n';
import { useBackToWeb } from '../../shared-webview/useBackToWeb';
import { taskApi } from '../../task/api';
import { dialogInfoApi } from '../info/api';
import type { Run } from './types';

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * 点富文本里的可点片段（会话页、长文阅读页、合并转发详情共用）：
 * `@成员` 打开资料页，`#任务` 打开任务，网址交给系统，`dootask://` 与微应用交给网页（结果在网页层时退出原生页），
 * 快捷命令填进输入栏（只有会话页给 `onFill`）
 */
export function useRunPress(onFill?: (text: string, how: 'set' | 'insert') => void) {
  const backToWeb = useBackToWeb();
  return useCallback((run: Run) => {
    if (run.fill) {
      onFill?.(run.text, run.fill);
      return;
    }
    if (run.app) {
      dialogInfoApi.openMicroApp(run.app)
        .then(({ leave }) => leave && backToWeb())
        .catch(failed);
      return;
    }
    if ((run.mention === 'user' || run.mention === 'me') && run.id) {
      router.push({ pathname: '/user-profile', params: { userid: run.id } });
      return;
    }
    if (run.mention === 'task' && run.id) {
      taskApi.open(run.id).catch(failed);
      return;
    }
    if (!run.href) return;
    if (!run.href.startsWith('dootask://')) {
      Linking.openURL(run.href).catch(() => {});
      return;
    }
    dialogInfoApi.openLink(run.href)
      .then(({ leave, toast }) => {
        if (toast) showToast({ message: toast, type: 'success' });
        if (leave) backToWeb();
      })
      .catch(failed);
  }, [onFill, backToWeb]);
}
