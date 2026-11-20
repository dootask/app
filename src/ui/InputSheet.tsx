import { useRef, useState } from 'react';
import { StyleSheet, Text, View, type KeyboardTypeOptions } from 'react-native';

import { showToast } from '../bridge/modules/eeui/ToastHost';
import { BottomSheet, type SheetControl } from './BottomSheet';
import { FilledInput } from './FilledInput';
import { t } from './i18n';
import { pushLayer, removeLayer } from './ModalStack';
import { SheetAction, sheetForm } from './SheetForm';
import { spacing, typography, useColors } from './tokens';

export interface InputSheetOptions {
  title: string;
  value?: string;
  placeholder?: string;
  /** 右上角确认按钮，默认「确定」 */
  okText?: string;
  /** 左上角，默认「取消」 */
  cancelText?: string;
  /** 确认按钮颜色：destructive 红色（如删除前填原因），warning 橙色，默认主色 */
  okStyle?: 'default' | 'destructive' | 'warning';
  /** 多行输入（随内容增高，到顶后滚动），回车换行；单行时回车即确认 */
  multiline?: boolean;
  /** 多行时显示字数 */
  maxLength?: number;
  /** 单行时的键盘类型（如只填数字） */
  keyboardType?: KeyboardTypeOptions;
  /**
   * 点确认，按钮转圈直到结果回来：resolve 关闭；reject 留着继续改，
   * 带错误信息时提示出来（校验不通过就 reject(new Error('请输入…'))）
   */
  onOk: (value: string) => Promise<unknown>;
  /** 取消、下拉、点遮罩或系统返回键关闭 */
  onCancel?: () => void;
}

/**
 * 输入弹窗（底部弹窗，网页 $A.modalInput 经桥接也走这里）：左上取消、右上确认，键盘弹出时整体抬起。
 * 放进弹窗栈：与对话框互相叠加，后弹的在上面
 */
export function showInputSheet(options: InputSheetOptions) {
  pushLayer((key) => <InputSheet layerKey={key} options={options} />);
}

const NUMBER_PADS = new Set<KeyboardTypeOptions | undefined>(['number-pad', 'decimal-pad', 'numeric', 'phone-pad']);

function InputSheet({ layerKey, options }: { layerKey: number; options: InputSheetOptions }) {
  const colors = useColors();
  const [value, setValue] = useState(options.value ?? '');
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const submitted = useRef(false);
  const multiline = !!options.multiline;

  const submit = ({ close }: SheetControl) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    options.onOk(value).then(() => {
      submitted.current = true;
      close();
    }, (error: unknown) => {
      loadingRef.current = false;
      setLoading(false);
      const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
      if (message) showToast({ message, type: 'error' });
    });
  };

  const onClose = () => {
    removeLayer(layerKey);
    if (!submitted.current) options.onCancel?.();
  };

  return (
    <BottomSheet
      title={options.title}
      cancelText={options.cancelText}
      onClose={onClose}
      // 等结果时不让关
      beforeClose={() => (loadingRef.current ? Promise.reject(new Error('loading')) : Promise.resolve())}
      right={(control) => (
        <SheetAction
          label={options.okText || t('确定')}
          busy={loading}
          color={options.okStyle === 'destructive' ? colors.danger : options.okStyle === 'warning' ? colors.warning : undefined}
          colors={colors}
          onPress={() => submit(control)}
        />
      )}
    >
      {(control) => (
        <View style={sheetForm.body}>
          {multiline ? (
            <View style={sheetForm.inset}>
              <FilledInput
                autoFocus
                value={value}
                onChangeText={setValue}
                placeholder={options.placeholder}
                maxLength={options.maxLength}
                multiline
                editable={!loading}
              />
              {!!options.maxLength && (
                <Text style={[typography.caption, styles.counter, { color: colors.text3 }]}>{`${value.length}/${options.maxLength}`}</Text>
              )}
            </View>
          ) : (
            <FilledInput
              autoFocus
              clearable
              value={value}
              onChangeText={setValue}
              placeholder={options.placeholder}
              maxLength={options.maxLength}
              keyboardType={options.keyboardType}
              // iOS 数字键盘没有回车键，设了 returnKeyType 时 RN 会在键盘上补一条「Done」工具条
              returnKeyType={NUMBER_PADS.has(options.keyboardType) ? undefined : 'done'}
              submitBehavior="submit"
              onSubmitEditing={() => submit(control)}
              editable={!loading}
              style={sheetForm.inset}
            />
          )}
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  counter: { alignSelf: 'flex-end', marginTop: spacing.xs },
});
