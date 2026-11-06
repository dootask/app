import { confirmDialog } from '../../ui/Dialog';
import type { Msg, TimesConfirm } from './api';
import { toastError, toastMsg } from './useTaskStatusMenu';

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
      ? confirmDialog({ title: res.confirm.title, message: res.confirm.content }).then(() => call(true))
      : res))
    .then((res) => {
      if ('msg' in res) toastMsg(res);
    })
    .catch((error: unknown) => {
      toastFailure(error);
      throw error;
    });
}
