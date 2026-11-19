import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AiGenerateSheet, GENERATE_TEXTS, type GenerateSource } from '../ai/AiGenerateSheet';
import { t } from '../../ui/i18n';
import { spacing, typography, type Colors } from '../../ui/tokens';
import { RichBlocks } from '../dialog/message/RichText';
import { addForm } from './addForm';
import { taskAddApi, type AiOutput } from './api';
import { descriptionTone } from './TaskDescription';

export const TASK_AI_TEXTS = [
  ...GENERATE_TEXTS,
  '描述你想创建的任务', 'AI 将生成标题、详细说明和子任务', '补充要求（选填）', 'AI 将在已填写的内容基础上完善标题、描述和子任务',
  '下周三前完成登录页改版，拆成设计、开发、测试', '整理本月客户反馈，列出需要修复的问题',
] as const;

const source: GenerateSource<AiOutput> = {
  models: taskAddApi.aiModels,
  // 背景每轮都取当时表单上的内容（同网页 TaskAdd）
  start: (request) => {
    const form = addForm.get();
    return taskAddApi.ai({
      ...request,
      name: form.name,
      content: form.content,
      templateId: form.templateId,
      hasOwner: form.owners.length > 0,
      hasTimes: form.times.end > 0,
      priorityName: form.priority?.name ?? '',
      projectName: form.place?.projectName ?? '',
      columnName: form.place?.columnName ?? '',
      subtasks: form.subtasks.map((item) => item.name),
    });
  },
  cancel: taskAddApi.aiCancel,
  subscribe: (listener) => taskAddApi.onAi(({ id, status, error, process, ...result }) => listener({ id, status, error, process, result })),
};

const isEmpty = ({ title, blocks, subtasks }: AiOutput) => !title && blocks.length === 0 && subtasks.length === 0;

/**
 * 新建任务的 AI 生成：按要求与已填的内容生成标题、描述与子任务，边生成边预览，可接着追问；
 * 应用时有标题换名称、有描述换描述、有子任务换掉原有的（addForm.applyAi）。已填了名称或描述时要求可以不写
 */
export function TaskAiSheet({ colors, onClose }: { colors: Colors; onClose: () => void }) {
  const filled = useMemo(() => {
    const form = addForm.get();
    return !!form.name.trim() || !!form.content;
  }, []);

  return (
    <AiGenerateSheet
      source={source}
      colors={colors}
      intro={filled
        ? { title: t('补充要求（选填）'), description: t('AI 将在已填写的内容基础上完善标题、描述和子任务') }
        : {
            title: t('描述你想创建的任务'),
            description: t('AI 将生成标题、详细说明和子任务'),
            examples: [t('下周三前完成登录页改版，拆成设计、开发、测试'), t('整理本月客户反馈，列出需要修复的问题')],
          }}
      allowEmpty={filled}
      isEmpty={isEmpty}
      renderResult={(result) => <Output result={result} colors={colors} />}
      onApply={({ title, content, subtasks }) => addForm.applyAi({ title, content: content ?? '', subtasks })}
      onClose={onClose}
    />
  );
}

function Output({ result: { title, blocks, subtasks }, colors }: { result: AiOutput; colors: Colors }) {
  return (
    <>
      {!!title && <Text style={[typography.title2, { color: colors.text }]}>{title}</Text>}
      {blocks.length > 0 && <RichBlocks blocks={blocks} tone={descriptionTone(colors)} compact />}
      {subtasks.length > 0 && (
        <View style={styles.subtasks}>
          {subtasks.map((name, index) => (
            // 生成中的列表只会往后加，用下标当 key
            <View key={index} style={styles.subtask}>
              <View style={[styles.circle, { borderColor: colors.text4 }]} />
              <Text style={[typography.callout, styles.subtaskName, { color: colors.text }]}>{name}</Text>
            </View>
          ))}
        </View>
      )}
    </>
  );
}

const CIRCLE = 14;

const styles = StyleSheet.create({
  subtasks: { gap: spacing.sm, paddingTop: spacing.xs },
  subtask: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  circle: { width: CIRCLE, height: CIRCLE, borderRadius: CIRCLE / 2, borderWidth: 1.5, marginTop: (typography.callout.lineHeight! - CIRCLE) / 2 },
  subtaskName: { flex: 1 },
});
