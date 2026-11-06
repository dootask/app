import { Keyboard, Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

import { getLegacyStoreModule } from '../../../../modules/legacy-store';
import { registerModule } from '../../dispatcher';
import { getDeviceInfo, getSafeAreaInsets } from './device';
import { openWeb } from './openWeb';
import { showDialog, type DialogButton, type DialogIcon } from '../../../ui/Dialog';
import { showInputSheet, type InputSheetOptions } from '../../../ui/InputSheet';
import { showToast } from './ToastHost';
import { checkAppUpdate } from './update';

// 与旧壳的应用级 idleTimerDisabled 对应，避免影响 Expo 开发工具的常亮锁。
const KEEP_AWAKE_TAG = 'dootask.eeui';

/** 输入弹窗、对话框点了要等网页处理结果的按钮：id → 回结果（true 关闭，false 留着） */
const pendingModals = new Map<string, (close: boolean) => void>();

/** 等网页调 modalDone(id, close)：关闭则 resolve，留着则 reject */
function waitDone(id: string) {
  return new Promise<void>((resolve, reject) => {
    pendingModals.set(id, (close) => (close ? resolve() : reject(new Error(''))));
  }).finally(() => pendingModals.delete(id));
}

const DIALOG_ICONS: readonly string[] = ['error', 'warning', 'success', 'info'] satisfies DialogIcon[];
const BUTTON_STYLES: readonly string[] = ['default', 'destructive', 'warning', 'cancel', 'secondary'] satisfies NonNullable<DialogButton['style']>[];
const OK_STYLES: readonly string[] = ['default', 'destructive', 'warning'] satisfies NonNullable<InputSheetOptions['okStyle']>[];

registerModule('eeui', {
  /** 旧壳的单按钮提示：点按钮回调 callbackRef */
  alert(page, options: unknown, callbackRef: unknown) {
    const data = options && typeof options === 'object' ? options as Record<string, unknown> : { title: options };
    showDialog({
      title: String(data.title ?? ''),
      message: String(data.message ?? ''),
      buttons: [{
        text: String(data.button ?? '确定'),
        onPress: () => (callbackRef ? page.callback(callbackRef, null) : undefined),
      }],
    });
  },

  /** options.action 为按钮文字时，点按钮回调 callbackRef（提示消失即释放） */
  toast(page, options: unknown, callbackRef: unknown) {
    const label = options && typeof options === 'object' ? (options as Record<string, unknown>).action : undefined;
    if (typeof label !== 'string' || !label || !callbackRef) {
      showToast(options);
      return;
    }
    showToast(options, { label, onPress: () => page.callback(callbackRef, null) }, () => page.release(callbackRef));
  },

  /**
   * 输入弹窗（$A.modalInput）：options 为 id、title、value、placeholder、okText、cancelText、okStyle、multiline、maxLength、numeric（只填数字，弹数字键盘）。
   * 点确定回调 { event: 'ok', value }（可多次），网页处理完调 modalDone(id, 是否关闭)；点取消回调 { event: 'cancel' } 并释放
   */
  modalInput(page, options: unknown, callbackRef: unknown) {
    if (!options || typeof options !== 'object' || !callbackRef) return;
    const data = options as Record<string, unknown>;
    const id = String(data.id ?? '');
    const text = (key: string) => (typeof data[key] === 'string' ? data[key] as string : undefined);
    showInputSheet({
      title: text('title') ?? '',
      value: text('value'),
      placeholder: text('placeholder'),
      okText: text('okText'),
      cancelText: text('cancelText'),
      okStyle: typeof data.okStyle === 'string' && OK_STYLES.includes(data.okStyle) ? data.okStyle as InputSheetOptions['okStyle'] : undefined,
      multiline: !!data.multiline,
      maxLength: typeof data.maxLength === 'number' ? data.maxLength : undefined,
      keyboardType: data.numeric ? 'number-pad' : undefined,
      onOk: (value) => {
        page.callback(callbackRef, { event: 'ok', value }, true);
        return waitDone(id).then(() => page.release(callbackRef));
      },
      onCancel: () => page.callback(callbackRef, { event: 'cancel' }),
    });
  },

  /**
   * 对话框（$A.modalConfirm / modalInfo / modalSuccess / modalWarning / modalError）：options 为 id、title、message（只认 <br> 与 <b>/<strong>）、icon、
   * buttons [{ text, style, wait }]。点按钮回调按钮下标；wait 的按钮转圈等网页调 modalDone(id, 是否关闭)，其余点了就关
   */
  modalDialog(page, options: unknown, callbackRef: unknown) {
    if (!options || typeof options !== 'object' || !callbackRef) return;
    const data = options as Record<string, unknown>;
    const id = String(data.id ?? '');
    const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
    const buttons = Array.isArray(data.buttons) ? data.buttons as Record<string, unknown>[] : [];
    showDialog({
      title: text(data.title),
      message: text(data.message),
      icon: typeof data.icon === 'string' && DIALOG_ICONS.includes(data.icon) ? data.icon as DialogIcon : undefined,
      buttons: buttons.map((button, index) => ({
        text: String(button.text ?? ''),
        style: typeof button.style === 'string' && BUTTON_STYLES.includes(button.style) ? button.style as DialogButton['style'] : undefined,
        onPress: () => {
          if (!button.wait) {
            page.callback(callbackRef, index);
            return undefined;
          }
          page.callback(callbackRef, index, true);
          return waitDone(id).then(() => page.release(callbackRef));
        },
      })),
    });
  },

  modalDone(_page, id: unknown, close: unknown) {
    pendingModals.get(String(id))?.(!!close);
  },

  openWeb(_page, url: unknown) {
    return openWeb(url);
  },

  keepScreenOn() {
    return activateKeepAwakeAsync(KEEP_AWAKE_TAG);
  },

  keepScreenOff() {
    return deactivateKeepAwake(KEEP_AWAKE_TAG);
  },

  keyboardHide(page) {
    // 旧 Android 只 hideSoftInput、不移除焦点（弹框取消后光标/选区原样保留）；
    // RN 的 Keyboard.dismiss 只作用于 RN TextInput，对 WebView 内输入框无效，故走原生收起
    if (Platform.OS === 'android') return getLegacyStoreModule().hideSoftInput();
    // 旧 iOS endEditing 会让输入框失焦
    page.inject('(function(){var el=document.activeElement;if(el&&typeof el.blur==="function")el.blur();})();true;');
    Keyboard.dismiss();
  },

  copyText(_page, text: unknown) {
    return Clipboard.setStringAsync(String(text ?? ''));
  },

  checkUpdate(page, callbackRef: unknown) {
    // 只查询不弹窗：结果交给前端用 $A.modalConfirm 提示（多语言），无回调时仅为兼容旧调用
    if (!callbackRef) return;
    return checkAppUpdate().then((result) => page.callback(callbackRef, result));
  },

  shakeToEditOn() {
    if (Platform.OS === 'ios') return getLegacyStoreModule().setShakeToEditEnabled(true);
  },

  shakeToEditOff() {
    if (Platform.OS === 'ios') return getLegacyStoreModule().setShakeToEditEnabled(false);
  },

  getSafeAreaInsets(page, callbackRef: unknown) {
    page.callback(callbackRef, getSafeAreaInsets(page));
  },

  getDeviceInfo(page, callbackRef: unknown) {
    page.callback(callbackRef, getDeviceInfo());
  },
});
