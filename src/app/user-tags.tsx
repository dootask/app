import { useLocalSearchParams } from 'expo-router';

import { UserTagsScreen } from '../features/user/UserTagsScreen';

/**
 * 个性标签管理，由用户资料页进入
 */
export default function UserTagsPage() {
  const { userid } = useLocalSearchParams<{ userid: string }>();
  return <UserTagsScreen userid={Number(userid) || 0} />;
}
