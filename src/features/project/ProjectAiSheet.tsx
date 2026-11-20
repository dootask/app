import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AiGenerateSheet, GENERATE_TEXTS, type GenerateSource } from '../ai/AiGenerateSheet';
import { t } from '../../ui/i18n';
import { spacing, typography, type Colors } from '../../ui/tokens';
import { projectAddApi, type ProjectDraft } from './api';

export const PROJECT_AI_TEXTS = [
  ...GENERATE_TEXTS,
  '描述你想创建的项目', 'AI 将生成项目名称和任务列表', '补充要求（选填）', 'AI 将在已填写的内容基础上完善名称和任务列表',
  '官网改版，下月底上线，按设计、开发、测试、发布推进', '搭建客户反馈处理流程，从收集到修复跟进',
] as const;

const isEmpty = ({ name, columns }: ProjectDraft) => !name && columns.length === 0;

/**
 * 新建项目的 AI 生成：按要求与已填的名称、列表生成项目名称和任务列表，边生成边预览，可接着追问
 * draft 每轮取当时表单上的内容作背景（同网页）；应用时有名称换名称、有列表换掉原有的。已填了内容时要求可以不写
 */
export function ProjectAiSheet({ draft, colors, onApply, onClose }: {
  draft: () => ProjectDraft; colors: Colors; onApply: (result: ProjectDraft) => void; onClose: () => void;
}) {
  const filled = useMemo(() => {
    const { name, columns } = draft();
    return !!name.trim() || columns.length > 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const source = useMemo<GenerateSource<ProjectDraft>>(() => ({
    models: projectAddApi.aiModels,
    start: (request) => projectAddApi.ai({ ...request, ...draft() }),
    cancel: projectAddApi.aiCancel,
    subscribe: (listener) => projectAddApi.onAi(({ id, status, error, process, name, columns }) => listener({ id, status, error, process, result: { name, columns } })),
  }), [draft]);

  return (
    <AiGenerateSheet
      source={source}
      colors={colors}
      intro={filled
        ? { title: t('补充要求（选填）'), description: t('AI 将在已填写的内容基础上完善名称和任务列表') }
        : {
            title: t('描述你想创建的项目'),
            description: t('AI 将生成项目名称和任务列表'),
            examples: [t('官网改版，下月底上线，按设计、开发、测试、发布推进'), t('搭建客户反馈处理流程，从收集到修复跟进')],
          }}
      allowEmpty={filled}
      isEmpty={isEmpty}
      renderResult={(result) => <Output result={result} colors={colors} />}
      onApply={onApply}
      onClose={onClose}
    />
  );
}

function Output({ result: { name, columns }, colors }: { result: ProjectDraft; colors: Colors }) {
  return (
    <>
      {!!name && <Text style={[typography.title2, { color: colors.text }]}>{name}</Text>}
      {columns.length > 0 && (
        <View style={styles.columns}>
          {columns.map((column, index) => (
            // 生成中的列表只会往后加，用下标当 key
            <View key={index} style={styles.column}>
              <Text style={[typography.callout, styles.index, { color: colors.text3 }]}>{`${index + 1}.`}</Text>
              <Text style={[typography.callout, styles.columnName, { color: colors.text }]}>{column}</Text>
            </View>
          ))}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  columns: { gap: spacing.sm, paddingTop: spacing.xs },
  column: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  index: { minWidth: 18 },
  columnName: { flex: 1 },
});
