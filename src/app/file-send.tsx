import { router, useLocalSearchParams } from 'expo-router';

import { showToast } from '../bridge/modules/eeui/ToastHost';
import { FORWARD_TEXTS, ForwardSheet } from '../features/dialog/ForwardSheet';
import { shellRequest } from '../features/shared-webview/shellRpc';
import { t, useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';

const TEXTS = [...FORWARD_TEXTS, '发送文件', '确认发送', '发送'] as const;

/** 网页文件页的「发送」：选会话或成员，确认时显示文件名、可附留言（透明页，下面仍是网页） */
export default function FileSendPage() {
  const colors = useColors();
  useTranslations(TEXTS);
  const { fileId, name } = useLocalSearchParams<{ fileId: string; name: string }>();
  return (
    <ForwardSheet
      title={t('发送文件')}
      confirmTitle={t('确认发送')}
      action={t('发送')}
      subject={name}
      aiOption={false}
      sourceOption={false}
      colors={colors}
      onSubmit={({ targets, message }) => shellRequest<{ msg: string }>('file.send', { fileId: Number(fileId), targets, message }).then(({ msg }) => {
        if (msg) showToast({ message: msg, type: 'success' });
      })}
      onClose={() => router.back()}
    />
  );
}
