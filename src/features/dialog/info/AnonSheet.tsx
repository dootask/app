import { useState } from 'react';
import { View } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../../ui/BottomSheet';
import { FilledInput } from '../../../ui/FilledInput';
import { t } from '../../../ui/i18n';
import { SheetAction, sheetForm } from '../../../ui/SheetForm';
import type { Colors } from '../../../ui/tokens';
import { dialogInfoApi as api } from './api';

export const ANON_TEXTS = ['发送匿名消息', '匿名发送', '匿名消息将通过匿名消息（机器人）发送给对方，不会记录你的任何身份信息', '操作失败'] as const;

/** 发匿名消息：由匿名机器人转发给对方 */
export function AnonSheet({ userid, colors, onClose }: { userid: number; colors: Colors; onClose: () => void }) {
  const [value, setValue] = useState('');
  const [sending, setSending] = useState(false);
  const text = value.trim();

  const send = (close: () => void) => {
    setSending(true);
    api.sendAnon(userid, text).then(({ msg }) => {
      if (msg) showToast({ message: msg, type: 'success' });
      close();
    }).catch((error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
      setSending(false);
    });
  };

  return (
    <BottomSheet
      title={t('发送匿名消息')}
      onClose={onClose}
      right={({ close }) => <SheetAction label={t('匿名发送')} disabled={!text} busy={sending} colors={colors} onPress={() => send(close)} />}
    >
      <View style={sheetForm.body}>
        <FilledInput
          value={value}
          onChangeText={setValue}
          autoFocus
          multiline
          maxLength={2000}
          placeholder={t('匿名消息将通过匿名消息（机器人）发送给对方，不会记录你的任何身份信息')}
          style={sheetForm.inset}
        />
      </View>
    </BottomSheet>
  );
}
