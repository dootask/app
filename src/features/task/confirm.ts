import { Alert } from 'react-native';

import { t } from '../../ui/i18n';
import type { Msg, TimesConfirm } from './api';
import { toastError, toastMsg } from './useTaskStatusMenu';

export const CONFIRM_TEXTS = ['确定', '取消'] as const;

/** 系统确认框：点确定 resolve，取消 reject（Android 不可点外面关闭，保证一定有结果） */
export function confirmAlert({ title, message, okText, destructive }: {
  title: string; message?: string; okText?: string; destructive?: boolean;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    Alert.alert(title, message, [
      { text: t('取消'), style: 'cancel', onPress: () => reject(new Error('')) },
      { text: okText ?? t('确定'), style: destructive ? 'destructive' : 'default', onPress: () => resolve() },
    ]);
  });
}

/** 取消确认框不算失败，不提示 */
export function toastFailure(error: unknown) {
  if (error instanceof Error && !error.message) return;
  toastError(error);
}

/**
 * 改计划时间（含领取）：网页要确认时（同步修改主任务 / 子任务、清除时间）先弹确认框，确认后再提交；
 * 成功提示结果，失败提示原因后 reject（弹窗留着）
 */
export function submitTimes(call: (confirmed: boolean) => Promise<Msg | TimesConfirm>): Promise<void> {
  return call(false)
    .then((res) => ('confirm' in res
      ? confirmAlert({ title: res.confirm.title, message: res.confirm.content }).then(() => call(true))
      : res))
    .then((res) => {
      if ('msg' in res) toastMsg(res);
    })
    .catch((error: unknown) => {
      toastFailure(error);
      throw error;
    });
}
