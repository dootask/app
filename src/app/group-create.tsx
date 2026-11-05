import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import type { Candidate } from '../features/dialog/info/api';
import { userApi } from '../features/user/api';
import { CREATE_GROUP_TEXTS, CreateGroupSheet } from '../features/user/CreateGroupSheet';
import { useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';

/**
 * 网页的「创建群组」（加号菜单、应用页、通讯录长按、网页资料弹窗）：透明页上只有建群弹窗，下面仍是网页
 * userids 为预选成员（逗号分隔，不含自己）；成员信息取到后再弹出，取不到的人不预选
 */
export default function GroupCreatePage() {
  const colors = useColors();
  useTranslations(CREATE_GROUP_TEXTS);
  const { userids } = useLocalSearchParams<{ userids?: string }>();
  const [ids] = useState(() => (userids ?? '').split(',').map(Number).filter((id) => id > 0));
  const [initial, setInitial] = useState<Candidate[] | null>(() => (ids.length === 0 ? [] : null));

  useEffect(() => {
    if (ids.length === 0) return;
    let stale = false;
    userApi.basics(ids).then((users) => !stale && setInitial(users), () => !stale && setInitial([]));
    return () => {
      stale = true;
    };
  }, [ids]);

  return initial && <CreateGroupSheet initial={initial} colors={colors} onClose={() => router.back()} />;
}
