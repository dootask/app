import { router, useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';

import type { ComposeCard } from '../features/dialog/DialogScreen';
import { USER_PICKER_TEXTS, UserPicker } from '../features/user/UserPicker';
import { t, useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';

const TEXTS = [...USER_PICKER_TEXTS, '选择群组发起投票', '选择群组发起接龙'] as const;

/**
 * 网页应用页的「群投票」「群接龙」：透明页上只有选群弹窗，下面仍是网页
 * 选好群后换成该群的会话页，并直接弹出发起投票 / 接龙（见 DialogScreen 的 compose）
 */
export default function GroupPickPage() {
  const colors = useColors();
  useTranslations(TEXTS);
  const { compose } = useLocalSearchParams<{ compose: ComposeCard }>();
  // 弹窗滑出、onClose 之后再换页
  const picked = useRef(0);
  return (
    <UserPicker
      title={t(compose === 'wordChain' ? '选择群组发起接龙' : '选择群组发起投票')}
      initial={[]}
      max={1}
      target="groups"
      colors={colors}
      onConfirm={(_, groups) => {
        picked.current = groups[0]?.dialogId ?? 0;
      }}
      onClose={() => {
        if (picked.current > 0) router.replace({ pathname: '/dialog', params: { dialogId: picked.current, compose } });
        else router.back();
      }}
    />
  );
}
