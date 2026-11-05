import { useLocalSearchParams } from 'expo-router';

import { TaskContentEditor } from '../features/task/TaskContentEditor';

/**
 * 任务描述编辑，由任务详情的描述进入
 */
export default function TaskContentPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <TaskContentEditor id={Number(id) || 0} />;
}
