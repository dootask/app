import { useLocalSearchParams } from 'expo-router';

import { TaskScreen } from '../features/task/TaskScreen';

/**
 * 原生任务详情页，由网页 openTask 经壳协议 shellOpenNative('task', {taskId}) 打开；
 * taskId 为子任务时打开它的主任务并定位到它
 */
export default function TaskPage() {
  const { taskId } = useLocalSearchParams<{ taskId: string }>();
  return <TaskScreen key={taskId} id={Number(taskId) || 0} />;
}
