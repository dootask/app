import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { takeNativePreload } from '../features/shared-webview/coordinator';
import { MOVE_TEXTS, TaskMoveSheet } from '../features/task/TaskMoveSheet';
import type { WebTask } from '../features/task/useTaskSession';
import { useTranslations } from '../ui/i18n';
import { useColors } from '../ui/tokens';

/**
 * 网页任务长按菜单的「移动」「复制」（看板、列表、仪表盘等）：透明页上只有移动 / 复制弹窗，下面仍是网页
 * 任务随打开请求带来（网页缓存里现成的），没带到直接退回
 */
export default function TaskMovePage() {
  const colors = useColors();
  useTranslations(MOVE_TEXTS);
  const { taskId, copy } = useLocalSearchParams<{ taskId: string; copy?: string }>();
  const [task] = useState(() => takeNativePreload<WebTask>('taskMove', 'taskId', taskId));

  useEffect(() => {
    if (!task) router.back();
  }, [task]);

  return task && <TaskMoveSheet task={task} copy={copy === '1'} colors={colors} onClose={() => router.back()} />;
}
