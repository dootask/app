import { dialogInfoApi, type DialogInfo, type Member } from './api';

/**
 * 会话信息页首帧用的内存缓存（App 运行期间有效）：会话页打开后预取一次，信息页每次取到新的都写回
 * 进信息页先显示缓存，聚焦后再刷新；成员要走网络，缓存的是上次看到的
 */
const infos = new Map<number, DialogInfo>();
const memberLists = new Map<number, Member[]>();

export function prefetchDialogInfo(dialogId: number) {
  dialogInfoApi.info(dialogId).then((info) => infos.set(dialogId, info)).catch(() => {});
}

export const dialogInfoCache = {
  info: (dialogId: number) => infos.get(dialogId) ?? null,
  members: (dialogId: number) => memberLists.get(dialogId) ?? null,
  saveInfo: (dialogId: number, info: DialogInfo) => infos.set(dialogId, info),
  saveMembers: (dialogId: number, members: Member[]) => memberLists.set(dialogId, members),
};
