import { useLocalSearchParams } from 'expo-router';

import { UserWorksScreen } from '../features/user/UserWorksScreen';

/**
 * 项目与任务，由用户资料页进入
 */
export default function UserWorksPage() {
  const { userid } = useLocalSearchParams<{ userid: string }>();
  return <UserWorksScreen userid={Number(userid) || 0} />;
}
