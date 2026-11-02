import { Linking, Platform } from 'react-native';

/** 用系统地图打开位置 */
export function openLocation({ title, lng, lat }: { title: string; lng: number; lat: number }) {
  const label = encodeURIComponent(title);
  const url = Platform.OS === 'ios'
    ? `http://maps.apple.com/?ll=${lat},${lng}&q=${label}`
    : `geo:${lat},${lng}?q=${lat},${lng}(${label})`;
  return Linking.openURL(url);
}
