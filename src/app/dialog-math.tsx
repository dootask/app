import { useLocalSearchParams } from 'expo-router';

import { MathScreen } from '../features/dialog/MathScreen';

/**
 * 查看数学公式，由消息里的公式卡片进入
 */
export default function DialogMathPage() {
  const { mathml, source } = useLocalSearchParams<{ mathml: string; source: string }>();
  return <MathScreen mathml={mathml || ''} source={source || ''} />;
}
