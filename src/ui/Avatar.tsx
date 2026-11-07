import { Image } from 'expo-image';
import { Layers, ListTodo, User, Users, type LucideIcon } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon } from './Icon';
import { avatarColors } from './tokens';

export type AvatarSize = 20 | 24 | 32 | 36 | 40 | 48 | 64 | 80;

/**
 * 全 App 头像统一规则（与网页 UserAvatar / DialogAvatar 一致）：
 * - 成员：有图显示图片；没图或加载失败时主色底加首字（中文取一个字，其他取前两个字符），给了 icon（如系统）显示图标
 * - 会话：有图显示图片；没图或加载失败时按群类型（部门、项目、任务 / OKR、普通群）显示图标与底色，单聊没有对方资料时显示单人图标
 */
export function UserAvatar({ uri, name, icon, size }: { uri?: string; name: string; icon?: LucideIcon; size: AvatarSize }) {
  return (
    <ImageOr uri={uri} size={size} color={avatarColors.user}>
      {icon
        ? <Icon icon={icon} color="#FFFFFF" size={Math.round(size * 0.6)} />
        : <Text style={[styles.initial, { fontSize: Math.round(size * 0.42) }]} allowFontScaling={false}>{avatarInitial(name)}</Text>}
    </ImageOr>
  );
}

/** 头像首字：中文取一个字，其他取前两个字符（与网页一致），没有名字时为 D */
export function avatarInitial(name: string) {
  const chars = Array.from(name.trim()).slice(0, 2);
  if (!chars.length) return 'D';
  return chars.every((c) => /[一-龥]/.test(c)) ? chars[0] : chars.join('');
}

// 图标与各字形在方框里的视觉占比（与网页 DialogAvatar 一致）
const DIALOG_ICONS: Record<string, { icon: LucideIcon; ratio: number }> = {
  department: { icon: Users, ratio: 0.5 },
  project: { icon: Layers, ratio: 0.6 },
  task: { icon: ListTodo, ratio: 0.57 },
  okr: { icon: ListTodo, ratio: 0.57 },
};

export function DialogAvatar({ uri, groupType = '', person, size }: { uri?: string; groupType?: string; person?: boolean; size: AvatarSize }) {
  const kind = person ? undefined : DIALOG_ICONS[groupType];
  const color = (!person && avatarColors.group[groupType as keyof typeof avatarColors.group]) || avatarColors.group.default;
  const { icon, ratio } = kind ?? { icon: person ? User : Users, ratio: 0.5 };
  return (
    <ImageOr uri={uri} size={size} color={color}>
      <Icon icon={icon} color="#FFFFFF" size={Math.round(size * ratio)} />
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
