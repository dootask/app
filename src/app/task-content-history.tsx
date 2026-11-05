import { useLocalSearchParams } from 'expo-router';

import { TaskContentHistory } from '../features/task/TaskContentHistory';

/**
 * 任务描述的历史版本列表，由任务详情的描述进入
 */
export default function TaskContentHistoryPage() {
  const { id, language } = useLocalSearchParams<{ id: string; language: string }>();
  return <TaskContentHistory id={Number(id) || 0} language={language ?? ''} />;
}
