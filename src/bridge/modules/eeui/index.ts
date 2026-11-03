import { Alert, Keyboard, Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

import { getLegacyStoreModule } from '../../../../modules/legacy-store';
import { registerModule } from '../../dispatcher';
import { getDeviceInfo, getSafeAreaInsets } from './device';
import { openWeb } from './openWeb';
import { showInputModal } from '../../../ui/InputModal';
import { showToast } from './ToastHost';
import { checkAppUpdate } from './update';

// 与旧壳的应用级 idleTimerDisabled 对应，避免影响 Expo 开发工具的常亮锁。
const KEEP_AWAKE_TAG = 'dootask.eeui';

/** 输入弹窗点了确定、等网页处理结果的：id → 回结果（true 关闭，false 留着继续改） */
const pendingInputs = new Map<string, (close: boolean) => void>();

registerModule('eeui', {
  alert(page, options: unknown, callbackRef: unknown) {
    const data = options && typeof options === 'object' ? options as Record<string, unknown> : { title: options };
    Alert.alert(
      String(data.title ?? ''),
      String(data.message ?? ''),
      [{ text: String(data.button ?? '确定'), onPress: () => page.callback(callbackRef, null) }],
      {
        cancelable: data.cancelable == null ? true : !!data.cancelable,
        // 旧壳取消时不触发确认回调，但桥内的函数仍需释放。
        onDismiss: () => page.release(callbackRef),
      },
    );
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
   * 输入弹窗（$A.modalInput）：options 为 id、title、value、placeholder、okText、cancelText、okTone、multiline、maxLength。
   * 点确定回调 { event: 'ok', value }（可多次），网页处理完调 modalInputDone(id, 是否关闭)；点取消回调 { event: 'cancel' } 并释放
   */
  modalInput(page, options: unknown, callbackRef: unknown) {
    if (!options || typeof options !== 'object' || !callbackRef) return;
    const data = options as Record<string, unknown>;
    const id = String(data.id ?? '');
    const text = (key: string) => (typeof data[key] === 'string' ? data[key] as string : undefined);
    showInputModal({
      title: text('title') ?? '',
      value: text('value'),
      placeholder: text('placeholder'),
      okText: text('okText'),
      cancelText: text('cancelText'),
      okTone: data.okTone === 'danger' || data.okTone === 'warning' ? data.okTone : 'primary',
      multiline: !!data.multiline,
      maxLength: typeof data.maxLength === 'number' ? data.maxLength : undefined,
      onOk: (value) => new Promise((resolve, reject) => {
        pendingInputs.set(id, (close) => (close ? resolve(true) : reject(new Error(''))));
        page.callback(callbackRef, { event: 'ok', value }, true);
      }).finally(() => pendingInputs.delete(id)).then(() => page.release(callbackRef)),
      onCancel: () => page.callback(callbackRef, { event: 'cancel' }),
    });
  },

  modalInputDone(_page, id: unknown, close: unknown) {
    pendingInputs.get(String(id))?.(!!close);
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
