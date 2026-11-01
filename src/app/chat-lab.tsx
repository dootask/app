import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { useAppTheme } from '../bridge/messages/theme';
import { LabScreen } from '../devtools/chat-lab/LabScreen';

/**
 * 会话列表稳定性实验页（开发用）
 * adb shell am start -a android.intent.action.VIEW -d "dootask://chat-lab?s=keyboard&run=1"
 * 参数：s 场景（见 devtools/chat-lab/scenarios.ts），run=1 自动执行，theme=dark|light 覆盖应用主题，
 * n 任意值（同一场景重跑时换一个，强制从首屏重新开始）；s=blank 显示空白页，录首屏场景前先切过来，便于在录像里分辨新旧画面
 */
export default function ChatLabPage() {
  const { s = 'first-long', run, theme, n } = useLocalSearchParams<{ s?: string; run?: string; theme?: string; n?: string }>();
  const app = useAppTheme();
  const themeName = theme === 'dark' || theme === 'light' ? theme : app.themeName === 'dark' ? 'dark' : 'light';
  if (s === 'blank') return <View style={{ flex: 1, backgroundColor: '#000' }} />;
  // 参数变化即重新挂载，保证每次从首屏开始
  return <LabScreen key={`${s}-${run}-${themeName}-${n}`} scenarioKey={s} autoRun={run === '1'} themeName={themeName} />;
}
