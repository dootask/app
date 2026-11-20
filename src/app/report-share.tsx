import { router, useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';

import { showToast } from '../bridge/modules/eeui/ToastHost';
import { FORWARD_TEXTS, ForwardSheet } from '../features/dialog/ForwardSheet';
import { shellRequest } from '../features/shared-webview/shellRpc';
import { userApi } from '../features/user/api';
import { t, useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';

const TEXTS = [...FORWARD_TEXTS, '分享报告到消息', '确认分享', '分享'] as const;

/**
 * 网页汇报的「分享」：选会话或成员，确认时显示汇报标题、可附留言（透明页，下面仍是网页）
 * 分享成功后打开最后一个会话（同网页）
 */
export default function ReportSharePage() {
  const colors = useColors();
  useTranslations(TEXTS);
  const { ids, titles } = useLocalSearchParams<{ ids: string; titles: string }>();
  const lastDialog = useRef(0);
  return (
    <ForwardSheet
      title={t('分享报告到消息')}
      confirmTitle={t('确认分享')}
      action={t('分享')}
      subject={titles}
      aiOption={false}
      sourceOption={false}
      colors={colors}
      onSubmit={({ targets, message }) => shellRequest<{ msg: string; dialogId: number }>('report.share', { ids: ids.split(',').map(Number), targets, message })
        .then(({ msg, dialogId }) => {
          lastDialog.current = dialogId;
          if (msg) showToast({ message: msg, type: 'success' });
        })}
      onClose={() => {
        router.back();
        if (lastDialog.current > 0) userApi.openDialog(lastDialog.current).catch(() => {});
      }}
    />
  );
}
