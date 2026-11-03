import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../../ui/BottomSheet';
import { t } from '../../../ui/i18n';
import { radius, spacing, typography, type Colors } from '../../../ui/tokens';
import { dialogInfoApi as api } from './api';

export const ANON_TEXTS = ['发送匿名消息', '匿名发送', '匿名消息将通过匿名消息（机器人）发送给对方，不会记录你的任何身份信息', '操作失败'] as const;

/** 发匿名消息：由匿名机器人转发给对方 */
export function AnonSheet({ userid, colors, onClose }: { userid: number; colors: Colors; onClose: () => void }) {
  const [value, setValue] = useState('');
  const [sending, setSending] = useState(false);
  const text = value.trim();
  return (
    <BottomSheet
      title={t('发送匿名消息')}
      onClose={onClose}
      right={({ close }) => (
        <Pressable
          hitSlop={8}
          disabled={!text || sending}
          onPress={() => {
            setSending(true);
            api.sendAnon(userid, text).then(({ msg }) => {
              if (msg) showToast({ message: msg, type: 'success' });
              close();
            }).catch((error: unknown) => {
              showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
              setSending(false);
            });
          }}
        >
          {sending
            ? <ActivityIndicator color={colors.text3} />
            : <Text style={[typography.body, { color: text ? colors.primaryText : colors.text4 }]}>{t('匿名发送')}</Text>}
        </Pressable>
      )}
    >
      <View style={styles.sheetBody}>
        <TextInput
          value={value}
          onChangeText={setValue}
          autoFocus
          multiline
          maxLength={2000}
          textAlignVertical="top"
          placeholder={t('匿名消息将通过匿名消息（机器人）发送给对方，不会记录你的任何身份信息')}
          placeholderTextColor={colors.text3}
          style={[typography.body, styles.anonInput, { backgroundColor: colors.fill, color: colors.text }]}
        />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetBody: { paddingHorizontal: spacing.page, paddingBottom: spacing.md },
  anonInput: { minHeight: 120, maxHeight: 240, borderRadius: radius.block, padding: spacing.md },
});
