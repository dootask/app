import { useLocalSearchParams } from 'expo-router';

import { TaskContentVersion } from '../features/task/TaskContentHistory';

/**
 * 任务描述的某个历史版本，由历史版本列表进入
 */
export default function TaskContentVersionPage() {
  const { id, historyId, time, language } = useLocalSearchParams<{ id: string; historyId: string; time: string; language: string }>();
  return <TaskContentVersion id={Number(id) || 0} historyId={Number(historyId) || 0} time={Number(time) || 0} language={language ?? ''} />;
}
