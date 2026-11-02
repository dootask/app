import { useLocalSearchParams } from 'expo-router';

import { UserProfileScreen } from '../features/user/UserProfileScreen';

/**
 * 用户资料页，由群聊头像、@某人、成员操作、单聊资料卡进入
 */
export default function UserProfilePage() {
  const { userid } = useLocalSearchParams<{ userid: string }>();
  return <UserProfileScreen userid={Number(userid) || 0} />;
}
