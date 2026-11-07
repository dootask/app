import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { FullWindowOverlay } from 'react-native-screens';
import { toast, Toaster, type ToastPosition, type ToastStyles } from 'sonner-native';

import { useAppTheme } from '../../messages/theme';
import { useColors } from '../../../ui/tokens';

const POSITIONS: Record<string, ToastPosition> = { top: 'top-center', middle: 'center', center: 'center', bottom: 'bottom-center' };

const VARIANTS = { success: toast.success, error: toast.error, warning: toast.warning, info: toast.info } as const;

// 带按钮时按钮放在文字右侧、垂直居中（sonner 默认放在文字下面），按钮配色见 ToastHost
const ACTION_STYLES: ToastStyles = {
  textContainer: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1 },
  buttons: { marginTop: 0 },
};

export interface ToastAction {
  label: string;
  onPress: () => void;
}

/**
 * 轻提示（网页端经桥接也走这里）：message；type 为 success / error / warning / info（带对应图标），不传为普通提示；
 * duration 毫秒，不传时 long 为 3.5 秒、否则 2 秒；gravity 为 top / middle / bottom，默认顶部。
 * 同样的文字连续提示只显示一条。action 为提示右侧的按钮（主色浅底胶囊，如收藏成功后的「修改备注」），点了执行并收起提示；
 * onClose 在提示消失时调用（不论是否点过按钮）
 */
export function showToast(options: unknown, action?: ToastAction, onClose?: () => void) {
  if (options == null) return;
  const data = typeof options === 'object' ? options as Record<string, unknown> : { message: options };
  const message = String(data.message ?? '');
  if (!message) return;
  const show = Object.hasOwn(VARIANTS, String(data.type)) ? VARIANTS[data.type as keyof typeof VARIANTS] : toast;
  show(message, {
    id: message,
    duration: typeof data.duration === 'number' ? data.duration : data.long ? 3500 : 2000,
    position: POSITIONS[String(data.gravity)] ?? 'top-center',
    styles: action ? ACTION_STYLES : undefined,
    action: action && {
      label: action.label,
      onClick: () => {
        action.onPress();
        toast.dismiss(message);
      },
    },
    onDismiss: onClose,
    onAutoClose: onClose,
  });
}

// 提示里的手势（上滑关闭）要在 GestureHandlerRootView 里；iOS 再放进独立的全屏窗口，盖得住原生弹出的页面
function Overlay({ children }: { children: ReactNode }) {
  const root = <GestureHandlerRootView style={StyleSheet.absoluteFill} pointerEvents="box-none">{children}</GestureHandlerRootView>;
  return Platform.OS === 'ios' ? <FullWindowOverlay>{root}</FullWindowOverlay> : root;
}

/** 由集成方在根布局的 Stack 后挂载一次，覆盖所有页面且不阻拦触摸。 */
export function ToastHost() {
  const { themeName } = useAppTheme();
  const colors = useColors();
  return (
    <Toaster
      theme={themeName === 'dark' ? 'dark' : 'light'}
      ToasterOverlayWrapper={Overlay}
      toastOptions={{
        // 主色浅底胶囊，高 30
        actionButtonStyle: { alignSelf: 'center', borderWidth: 0, paddingHorizontal: 12, paddingVertical: 5, backgroundColor: colors.primarySoft },
        actionButtonTextStyle: { color: colors.primaryText },
      }}
    />
  );
}
