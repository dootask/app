import { Plus, Sparkles, X } from 'lucide-react-native';
import { type ComponentRef, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { BottomSheet, SheetScrollView } from '../../ui/BottomSheet';
import { Chip } from '../../ui/Chip';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { showInputSheet } from '../../ui/InputSheet';
import { LineInput } from '../../ui/LineInput';
import { ListRow } from '../../ui/List';
import { SheetAction, SheetCard, SheetLabel, sheetForm } from '../../ui/SheetForm';
import { type Colors, pressed, radius, spacing, typography } from '../../ui/tokens';
import { projectAddApi, type ColumnTemplate, type ProjectDraft } from './api';
import { PROJECT_AI_TEXTS, ProjectAiSheet } from './ProjectAiSheet';

export const PROJECT_ADD_TEXTS = [
  ...PROJECT_AI_TEXTS,
  '新建项目', '取消', '创建', '项目名称', '任务列表', '空白模板', '清空', '添加列表', '修改列表', '列表名称', '开启工作流', '项目名称至少(*)个字！', '删除', '操作失败', 'AI 生成',
] as const;

/** 同网页：名称至少 2 个字 */
const NAME_MIN = 2;

/**
 * 新建项目：名称、任务列表与是否开启工作流，创建后打开新项目（同网页 AddProjectModal）
 * - 任务列表为空时列出模板（默认空白模板），点模板填入它的列表；有列表后可改名（点）、删除（×）、添加，「清空」回到选模板
 * - 名称同新建任务小窗（大字号、无底框），右侧 AI 按钮（AI 可用时）：生成名称和任务列表，应用后填入
 * - 新项目等弹窗滑出、onClose 之后再打开（使用方在 onClose 里退出页面时，项目页开在退出之后）
 */
export function ProjectAddSheet({ templates, ai, colors, onClose }: { templates: ColumnTemplate[]; ai: boolean; colors: Colors; onClose: () => void }) {
  const [name, setName] = useState('');
  const [columns, setColumns] = useState<string[]>([]);
  const [flow, setFlow] = useState(true);
  const [aiOpen, setAiOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  // 关闭动画里调用的是点「创建」那一刻的 onClose，新项目 ID 用 ref 才读得到
  const created = useRef(0);
  const nameInput = useRef<ComponentRef<typeof LineInput>>(null);
  // 打开即聚焦名称（effect 晚于弹窗打开时收键盘，原生 autoFocus 会被收掉）
  useEffect(() => {
    nameInput.current?.focus();
  }, []);
  // AI 每轮取当时的表单内容
  const draft = useRef<ProjectDraft>({ name, columns });
  useLayoutEffect(() => {
    draft.current = { name, columns };
  }, [name, columns]);
  const getDraft = useCallback(() => draft.current, []);

  const unique = (list: string[]) => [...new Set(list.map((item) => item.trim()).filter(Boolean))];

  const editColumn = (index: number | null) => showInputSheet({
    title: t(index === null ? '添加列表' : '修改列表'),
    value: index === null ? '' : columns[index],
    placeholder: t('列表名称'),
    onOk: async (value) => {
      const text = value.trim();
      if (!text) return;
      setColumns((list) => unique(index === null ? [...list, text] : list.map((item, i) => (i === index ? text : item))));
    },
  });

  const create = (close: () => void) => {
    if (name.trim().length < NAME_MIN) {
      showToast({ message: t('项目名称至少(*)个字！', NAME_MIN), type: 'error' });
      return;
    }
    setCreating(true);
    projectAddApi.submit({ name: name.trim(), columns, flow }).then(({ projectId, msg }) => {
      created.current = projectId;
      if (msg) showToast({ message: msg, type: 'success' });
      close();
    }, (error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
      setCreating(false);
    });
  };

  return (
    <BottomSheet
      list
      title={t('新建项目')}
      onClose={() => {
        onClose();
        if (created.current > 0) projectAddApi.open(created.current).catch(() => {});
      }}
      right={({ close }) => <SheetAction label={t('创建')} disabled={!name.trim()} busy={creating} colors={colors} onPress={() => create(close)} />}
      overlay={aiOpen && (
        <ProjectAiSheet
          draft={getDraft}
          colors={colors}
          onApply={(result) => {
            if (result.name) setName(result.name);
            if (result.columns.length > 0) setColumns(unique(result.columns));
          }}
          onClose={() => setAiOpen(false)}
        />
      )}
    >
      <SheetScrollView contentContainerStyle={sheetForm.body} keyboardShouldPersistTaps="handled">
        <View style={styles.nameRow}>
          <LineInput
            ref={nameInput}
            value={name}
            onChangeText={setName}
            placeholder={t('项目名称')}
            placeholderTextColor={colors.text4}
            selectionColor={colors.primary}
            returnKeyType="done"
            style={[styles.name, { color: colors.text }]}
          />
          {ai && (
            <Pressable
              onPress={() => setAiOpen(true)}
              hitSlop={8}
              accessibilityLabel={t('AI 生成')}
              style={({ pressed: down }) => [styles.ai, down && { backgroundColor: colors.fill }]}
            >
              <Icon icon={Sparkles} color={colors.text3} size={20} />
            </Pressable>
          )}
        </View>
        <SheetLabel
          label={t('任务列表')}
          colors={colors}
          right={columns.length > 0 && (
            <Pressable onPress={() => setColumns([])} hitSlop={8} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
              <Text style={[typography.footnote, { color: colors.primaryText }]}>{t('清空')}</Text>
            </Pressable>
          )}
        />
        <View style={styles.chips}>
          {columns.length === 0
            ? (
              <>
                <Chip label={t('空白模板')} active colors={colors} onPress={() => {}} />
                {templates.map((item, index) => (
                  <Chip key={index} label={item.name} active={false} colors={colors} onPress={() => setColumns(unique(item.columns))} />
                ))}
              </>
            )
            : columns.map((column, index) => (
              <Pressable
                key={column}
                onPress={() => editColumn(index)}
                style={({ pressed: down }) => [styles.column, { backgroundColor: colors.fill }, down && { opacity: pressed.iconOpacity }]}
              >
                <Text style={[typography.subhead, styles.columnText, { color: colors.text }]} numberOfLines={1}>{column}</Text>
                <Pressable onPress={() => setColumns(columns.filter((_, i) => i !== index))} hitSlop={8} accessibilityLabel={t('删除')}>
                  <Icon icon={X} color={colors.text3} size={14} />
                </Pressable>
              </Pressable>
            ))}
          <Pressable
            onPress={() => editColumn(null)}
            accessibilityLabel={t('添加列表')}
            style={({ pressed: down }) => [styles.add, { borderColor: colors.text4 }, down && { opacity: pressed.iconOpacity }]}
          >
            <Icon icon={Plus} color={colors.text2} size={16} />
          </Pressable>
        </View>
        <SheetCard colors={colors}>
          <ListRow label={t('开启工作流')} switchValue={flow} onSwitch={setFlow} colors={colors} />
        </SheetCard>
      </SheetScrollView>
    </BottomSheet>
  );
}

const CHIP_HEIGHT = 36;
const AI_BUTTON = 32;

const styles = StyleSheet.create({
  /** 同新建任务小窗：大字号名称，右侧 ✨ 与名称同一行 */
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.page },
  // 固定高度：不给时 iOS 按字形撑高，输入英文（系统字体）比空白、中文（占位与苹方）高一截，行会跳
  name: { flex: 1, height: typography.title1.lineHeight + spacing.xs * 2, padding: 0, fontSize: typography.title1.fontSize, fontWeight: typography.title1.fontWeight },
  ai: { width: AI_BUTTON, height: AI_BUTTON, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.page, marginBottom: spacing.md },
  column: { height: CHIP_HEIGHT, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingLeft: spacing.md, paddingRight: spacing.sm + 2, borderRadius: radius.pill },
  columnText: { flexShrink: 1 },
  add: { width: CHIP_HEIGHT, height: CHIP_HEIGHT, borderRadius: CHIP_HEIGHT / 2, borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
});
