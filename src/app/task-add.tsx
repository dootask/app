import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { startTaskAdd, type AddPreset } from '../features/task/addForm';
import { TaskAddScreen } from '../features/task/TaskAddScreen';

/**
 * 原生新建任务整页，表单见 addForm：由半屏快速添加（TaskQuickAdd）的「展开」进入（沿用已填的表单），
 * 或由网页的「添加任务」经 shellOpenNative('taskAdd', {preset}) 打开（preset 为 AddPreset 的 JSON，重新开始一次新建）
 */
export default function TaskAddPage() {
  const { preset } = useLocalSearchParams<{ preset?: string }>();
  // 先于页面读表单开始新建，第一帧就是新的
  useState(() => {
    if (preset !== undefined) startTaskAdd(parsePreset(preset));
  });
  return <TaskAddScreen />;
}

function parsePreset(text: string): AddPreset {
  try {
    return JSON.parse(text) as AddPreset;
  } catch {
    return {};
  }
}
