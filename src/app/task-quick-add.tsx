import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { startTaskAdd, type AddPreset } from '../features/task/addForm';
import { TaskQuickAdd } from '../features/task/TaskQuickAdd';
import { useColors } from '../ui/tokens';

/**
 * 网页的「添加任务」（应用页、项目页、日历、加号菜单等）经 shellOpenNative('taskQuickAdd', {preset}) 打开：
 * 透明页上只有半屏快速添加，下面仍是网页；「展开」把这一页换成整页 /task-add（表单原样带过去）
 */
export default function TaskQuickAddPage() {
  const colors = useColors();
  const { preset } = useLocalSearchParams<{ preset?: string }>();
  // 先于弹窗读表单开始新建，第一帧就是新的
  useState(() => startTaskAdd(parsePreset(preset)));
  return <TaskQuickAdd colors={colors} onClose={() => router.back()} onExpand={() => router.replace('/task-add')} />;
}

function parsePreset(text = ''): AddPreset {
  try {
    return text ? (JSON.parse(text) as AddPreset) : {};
  } catch {
    return {};
  }
}
