import { useLocalSearchParams } from 'expo-router';

import { MicroAppSheet } from '../features/micro-app/MicroAppScreen';

/** 半屏面板打开的应用（features/micro-app）：透明页上的底部弹层 */
export default function MicroAppSheetRoute() {
  const { name } = useLocalSearchParams<{ name: string }>();
  return <MicroAppSheet name={String(name ?? '')} />;
}
