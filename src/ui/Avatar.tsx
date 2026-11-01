import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { avatarColors } from './tokens';

export type AvatarSize = 20 | 24 | 32 | 40 | 48 | 64 | 80;

/** 用户头像底色：按 userid 取色板之一 */
export function userAvatarColor(userid: number): string {
  return avatarColors.user[Math.abs(userid) % avatarColors.user.length];
}

/**
 * 头像：有图显示图片，无图或加载失败时为底色加首字
 */
export function Avatar({ uri, name, color, size }: { uri?: string; name: string; color: string; size: AvatarSize }) {
  const [failed, setFailed] = useState(false);
  const shape = { width: size, height: size, borderRadius: size / 2 };
  if (uri && !failed) {
    return <Image source={uri} style={shape} onError={() => setFailed(true)} recyclingKey={uri} />;
  }
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? '';
  return (
    <View style={[shape, styles.fallback, { backgroundColor: color }]}>
      <Text style={[styles.initial, { fontSize: Math.round(size * 0.42) }]} allowFontScaling={false}>{initial}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: { alignItems: 'center', justifyContent: 'center' },
  initial: { color: '#FFFFFF', fontWeight: '500' },
});
