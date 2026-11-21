import { useLocalSearchParams } from 'expo-router';

import { MicroAppPage } from '../features/micro-app/MicroAppScreen';

/** 整页打开的应用（features/micro-app） */
export default function MicroAppRoute() {
  const { name } = useLocalSearchParams<{ name: string }>();
  return <MicroAppPage name={String(name ?? '')} />;
}
