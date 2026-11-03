import { Image } from 'expo-image';
import { Layers, ListTodo, Users, type LucideIcon } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon } from './Icon';
import { avatarColors } from './tokens';

export type AvatarSize = 20 | 24 | 32 | 36 | 40 | 48 | 64 | 80;

/**
 * 全 App 头像统一规则（与网页一致）：
 * - 用户：有图显示图片（服务端总会给：自传的、机器人专属的或文字头像）；没取到或加载失败时底色加首字，机器人用机器人底色，其他人按 userid 取色
 * - 群：有群头像显示图片，否则按群类型（部门、项目、任务 / OKR、普通群）显示图标与底色
 */
export function UserAvatar({ userid, uri, name, bot, size }: { userid: number; uri?: string; name: string; bot?: boolean; size: AvatarSize }) {
  const color = bot ? avatarColors.bot : avatarColors.user[Math.abs(userid) % avatarColors.user.length];
  return (
    <ImageOr uri={uri} size={size} color={color}>
      <Text style={[styles.initial, { fontSize: Math.round(size * 0.42) }]} allowFontScaling={false}>{Array.from(name.trim())[0]?.toUpperCase() ?? ''}</Text>
    </ImageOr>
  );
}

// 与网页一致（feat/lucide-icon 分支的会话头像图标）
const GROUP_ICONS: Record<string, LucideIcon> = {
  department: Users,
  project: Layers,
  task: ListTodo,
  okr: ListTodo,
};

export function GroupAvatar({ uri, groupType, size }: { uri?: string; groupType: string; size: AvatarSize }) {
  const color = avatarColors.group[groupType as keyof typeof avatarColors.group] ?? avatarColors.group.default;
  return (
    <ImageOr uri={uri} size={size} color={color}>
      <Icon icon={GROUP_ICONS[groupType] ?? Users} color="#FFFFFF" size={Math.round(size * 0.55)} />
    </ImageOr>
  );
}

/** 圆形图片；没有图或加载失败时为底色加 children。换了地址会重新加载 */
function ImageOr({ uri, size, color, children }: { uri?: string; size: number; color: string; children: ReactNode }) {
  const [failedUri, setFailedUri] = useState<string>();
  const shape = { width: size, height: size, borderRadius: size / 2 };
  if (uri && uri !== failedUri) {
    return <Image source={uri} style={shape} onError={() => setFailedUri(uri)} recyclingKey={uri} />;
  }
  return <View style={[shape, styles.fallback, { backgroundColor: color }]}>{children}</View>;
}

const styles = StyleSheet.create({
  fallback: { alignItems: 'center', justifyContent: 'center' },
  initial: { color: '#FFFFFF', fontWeight: '500' },
});
