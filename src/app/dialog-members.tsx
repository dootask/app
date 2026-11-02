import { useLocalSearchParams } from 'expo-router';

import { MembersScreen } from '../features/dialog/info/MembersScreen';

/**
 * 群成员页，由会话信息页进入；mode 为 transfer（选新群主）或 add（邀请成员）
 */
export default function DialogMembersPage() {
  const { dialogId, mode } = useLocalSearchParams<{ dialogId: string; mode?: 'transfer' | 'add' }>();
  return <MembersScreen key={mode ?? 'list'} dialogId={Number(dialogId) || 0} mode={mode} />;
}
