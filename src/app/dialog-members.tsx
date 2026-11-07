import { useLocalSearchParams } from 'expo-router';

import { MembersScreen } from '../features/dialog/info/MembersScreen';

/**
 * 群成员页，由会话信息页进入；mode 为 transfer 时选新群主
 */
export default function DialogMembersPage() {
  const { dialogId, mode } = useLocalSearchParams<{ dialogId: string; mode?: 'transfer' }>();
  return <MembersScreen key={mode ?? 'list'} dialogId={Number(dialogId) || 0} mode={mode} />;
}
