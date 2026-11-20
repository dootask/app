import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { userSelectApi, type UserSelectConfig } from '../features/user/pickerApi';
import { pickKey } from '../features/user/pickerParts';
import { USER_PICKER_TEXTS, UserPicker } from '../features/user/UserPicker';
import { useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';

/**
 * 网页的选人弹窗（UserSelect、UserSelectModal）在 App 竖屏时改开这里：透明页上只有人员选择，下面仍是网页
 * 选项由网页按打开时的 session 给（userSelect.init）；确定交回网页确认，网页收下才关；关掉告知网页
 */
export default function UserSelectPage() {
  const colors = useColors();
  useTranslations(USER_PICKER_TEXTS);
  const { session } = useLocalSearchParams<{ session: string }>();
  const [config, setConfig] = useState<UserSelectConfig | null>(null);

  useEffect(() => {
    userSelectApi.init(session).then(setConfig, () => router.back());
  }, [session]);

  if (!config) return null;
  return (
    <UserPicker
      title={config.title}
      initial={config.initial}
      max={config.max || undefined}
      disabled={Object.fromEntries(config.disabled.map((userid) => [userid, '']))}
      locked={new Set(config.locked)}
      humans={config.humans}
      target={config.target}
      scope={config.scope ?? undefined}
      selfIncluded={false}
      selectAll={config.selectAll}
      showDisable={config.showDisable}
      colors={colors}
      onConfirm={(users, groups) => userSelectApi.submit(session, [...users, ...groups].map(pickKey)).then((ok) => {
        if (!ok) throw new Error();
      })}
      onClose={() => {
        userSelectApi.close(session).catch(() => {});
        router.back();
      }}
    />
  );
}
