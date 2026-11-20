import { router, useLocalSearchParams } from 'expo-router';

import { SEND_TEXTS, TaskSendSheet } from '../features/task/TaskSendSheet';
import { useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';

/** 网页任务长按菜单的「发送」（看板、列表、仪表盘等）：透明页上只有发送任务弹窗，下面仍是网页 */
export default function TaskSendPage() {
  const colors = useColors();
  useTranslations(SEND_TEXTS);
  const { taskId } = useLocalSearchParams<{ taskId: string }>();
  return <TaskSendSheet taskId={Number(taskId) || 0} colors={colors} onClose={() => router.back()} />;
}
