import { useLocalSearchParams } from 'expo-router';

import { UserGroupsScreen } from '../features/user/UserGroupsScreen';

/**
 * 共同群组（self 为 1 时是我的群组），由用户资料页进入
 */
export default function UserGroupsPage() {
  const { userid, self } = useLocalSearchParams<{ userid: string; self?: string }>();
  return <UserGroupsScreen userid={Number(userid) || 0} self={self === '1'} />;
}
