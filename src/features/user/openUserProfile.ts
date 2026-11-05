import type { WebUser } from '../dialog/message/types';
import { openNativePage } from '../shared-webview/coordinator';

/** 打开某人的资料页；知道头像、名字时带上，资料页先显示它们 */
export function openUserProfile(userid: number, user?: WebUser | null): void {
  openNativePage('userProfile', { userid: String(userid) }, user ?? undefined);
}
