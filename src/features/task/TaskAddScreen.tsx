import { router, usePreventRemove } from 'expo-router';
import { AlignLeft, CalendarClock, ChevronDown, Eye, Flag, ListPlus, Sparkles, SquarePen, UserRound, UsersRound } from 'lucide-react-native';
import { useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showDialog } from '../../ui/Dialog';
import { UserAvatar } from '../../ui/Avatar';
import { Chip } from '../../ui/Chip';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { LineInput } from '../../ui/LineInput';
import { PageHeader } from '../../ui/PageHeader';
import { inputTypography, pressed, radius, size, spacing, typography, useColors, type Colors } from '../../ui/tokens';
import { RichBlocks } from '../dialog/message/RichText';
import type { Block, WebUser } from '../dialog/message/types';
import { formatDay, formatTime } from '../dialog/parts';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { addForm, canSubmit, isAddDirty, NAME_MAX, submitTaskAdd, useAddForm, useContentPreview, type DraftSubtask } from './addForm';
import { ADD_PICKER_TEXTS, useAddPickers } from './AddPickers';
import { taskApi } from './api';
import { toastFailure } from './confirm';
import { CUSTOM_FIELD_TEXTS, CustomFieldValue, useCustomFieldEditor } from './CustomFieldEditors';
import { resolveCustomFieldIcon } from './customFieldIcons';
import { TASK_AI_TEXTS, TaskAiSheet } from './TaskAiSheet';
import { DESCRIPTION_TEXTS, descriptionTone } from './TaskDescription';
import { People, PriorityPill, PropRow, PropText } from './TaskProps';
import { AddRow, RowSeparator, SectionButton, TaskSection } from './TaskSection';
import { formatRange } from './times';

const TEXTS = [
  ...ADD_PICKER_TEXTS, ...DESCRIPTION_TEXTS, ...TASK_AI_TEXTS, ...CUSTOM_FIELD_TEXTS,
  '新建任务', '添加', '任务名称', '添加描述', '暂无项目', '更多', '查看', '添加成功', '子任务', '添加子任务',
  '确定要放弃新建任务吗？', '放弃', '加载失败',
] as const;

const SUBTASK_INDENT = spacing.lg + 22 + spacing.md;
/** 描述预览超过这个高度先折叠，点「展开」看完整 */
const PREVIEW_MAX = 240;

/**
 * 原生新建任务整页（/task-add，从半屏快速添加「展开」或网页「添加任务」进入，表单见 addForm）：
 * 标题下为项目与列表，名称（右侧 ✨ 为 AI 生成，同网页）、模板、属性（负责人 / 协助人员 / 计划时间 / 优先级 / 可见性）、描述、子任务，能力同网页 TaskAdd
 * 返回直接回到打开它的页面（会话或网页）
 */
export function TaskAddScreen() {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const form = useAddForm();
  const pickers = useAddPickers(colors);
  const fieldEditor = useCustomFieldEditor({ language: form.init?.language ?? 'zh-Hans', colors });
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const { init, place, content } = form;

  const preview = useContentPreview(content);

  const disablePrevention = usePreventRemove(!done && isAddDirty(form), ({ repeat }) => {
    showDialog({ title: t('确定要放弃新建任务吗？'), buttons: [
      { text: t('取消'), style: 'cancel' },
      { text: t('放弃'), style: 'destructive', onPress: repeat },
    ] });
  });

  const valid = canSubmit(form) && !saving;
  const submit = () => {
    if (!valid) return;
    setSaving(true);
    submitTaskAdd(pickers.checkConflicts)
      .then(({ msg, id }) => {
        setDone(true);
        disablePrevention();
        showToast({ message: msg || t('添加成功'), type: 'success', duration: 5000 }, { label: t('查看'), onPress: () => taskApi.open(id).catch(() => {}) });
        router.back();
      })
      .catch(toastFailure)
      .finally(() => setSaving(false));
  };

  const header = (
    <PageHeader
      title={t('新建任务')}
      colors={colors}
      onBack={() => router.back()}
      subtitle={init && place && (
        <Pressable
          onPress={() => pickers.open('place')}
          hitSlop={{ top: 4, bottom: 8, left: 8, right: 8 }}
          style={({ pressed: down }) => [styles.place, down && { opacity: pressed.iconOpacity }]}
        >
          <Text style={[typography.caption, styles.placeText, { color: colors.text2 }]} numberOfLines={1}>
            {place.projectName}
            <Text style={{ color: colors.text3 }}>{'  /  '}</Text>
            {place.columnName}
          </Text>
          <Icon icon={ChevronDown} color={colors.text3} size={12} />
        </Pressable>
      )}
      right={init && place && (
        <Pressable
          disabled={!valid}
          onPress={submit}
          style={({ pressed: down }) => [styles.submit, { backgroundColor: valid || saving ? colors.primary : colors.fill, opacity: down ? 0.85 : 1 }]}
        >
          {saving
            ? <ActivityIndicator size="small" color="#FFFFFF" />
            : <Text style={[typography.subhead, styles.submitText, { color: valid ? '#FFFFFF' : colors.text4 }]}>{t('添加')}</Text>}
        </Pressable>
      )}
    />
  );

  if (!init || !place) {
    const message = form.status === 'failed' ? form.error || t('加载失败') : init ? t('暂无项目') : '';
    return (
      <View style={[styles.page, { backgroundColor: colors.surface }]}>
        {header}
        {message
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{message}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
      </View>
    );
  }

  const { owners, assists, times, priority, visibility, visibilityUsers, subtasks, templateId } = form;
  const users: Record<number, WebUser> = Object.fromEntries([
    ...init.self,
    ...(form.members?.list ?? []),
    ...(form.customFields?.users ?? []),
  ].map((user) => [user.userid, user]));
  const templateList = form.templates?.projectId === place.projectId ? form.templates : null;
  const customFields = form.customFields?.projectId === place.projectId ? form.customFields.list : [];
  const projectMembers = form.members?.projectId === place.projectId ? form.members.list : undefined;
  const openContent = () => router.push({ pathname: '/task-content', params: { id: 0 } });

  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      {header}
      <KeyboardAwareScrollView
        bottomOffset={spacing.xl}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxl }}
      >
        <View style={[styles.hero, init.ai && styles.heroRow]}>
          <TextInput
            ref={nameInput}
            value={form.name}
            onChangeText={(text) => {
              // 回车当作完成（名称不换行）
              if (text.includes('\n')) nameInput.current?.blur();
              addForm.update({ name: text.replace(/\n/g, ' ') });
            }}
            multiline
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            maxLength={NAME_MAX}
            placeholder={t('任务名称')}
            placeholderTextColor={colors.text4}
            selectionColor={colors.primary}
            style={[inputTypography.body, typography.title1, styles.name, init.ai && styles.nameFlex, { color: colors.text }]}
          />
          {init.ai && (
            <Pressable onPress={() => setAiOpen(true)} hitSlop={8} accessibilityLabel={t('AI 生成')} style={({ pressed: down }) => [styles.ai, down && { backgroundColor: colors.fill }]}>
              <Icon icon={Sparkles} color={colors.text3} size={20} />
            </Pressable>
          )}
        </View>
        {!!templateList && (templateList.list.length > 0 || templateList.more) && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.templates}>
            {templateList.list.map((item) => (
              <Chip key={item.id} label={item.name} active={item.id === templateId} colors={colors} onPress={() => pickers.pickTemplate(item)} />
            ))}
            {templateList.more && <Chip label={t('更多')} active={false} colors={colors} onPress={() => pickers.open('templates')} />}
          </ScrollView>
        )}

        <View style={styles.props}>
          <PropRow icon={UserRound} label={t('负责人')} editable colors={colors} onPress={() => pickers.open('owners')}>
            {owners.length > 0 ? <People ids={owners} users={users} colors={colors} /> : <Unset colors={colors} />}
          </PropRow>
          <PropRow icon={UsersRound} label={t('协助人员')} editable colors={colors} onPress={() => pickers.open('assists')}>
            {assists.length > 0 ? <People ids={assists} users={users} colors={colors} /> : <Unset colors={colors} />}
          </PropRow>
          <PropRow icon={CalendarClock} label={t('计划时间')} editable colors={colors} onPress={pickers.pressTime}>
            {times.start > 0 ? <PropText colors={colors}>{formatRange(times.start, times.end)}</PropText> : <Unset colors={colors} />}
          </PropRow>
          {form.priorities.length > 0 && (
            <PropRow icon={Flag} label={t('优先级')} editable colors={colors} onPress={pickers.pressPriority}>
              {priority ? <PriorityPill name={priority.name} color={priority.color} colors={colors} /> : <Unset colors={colors} />}
            </PropRow>
          )}
          <PropRow icon={Eye} label={t('可见性')} editable colors={colors} onPress={pickers.pressVisibility}>
            {visibility === 3
              ? <People ids={visibilityUsers} users={users} colors={colors} />
              : <PropText colors={colors}>{t(visibility === 1 ? '项目人员可见' : '任务人员可见')}</PropText>}
          </PropRow>
          {customFields.map((field) => (
            <PropRow
              key={field.id}
              icon={resolveCustomFieldIcon(field)}
              label={field.name}
              required={field.required}
              editable
              colors={colors}
              onPress={() => fieldEditor.edit(
                field,
                form.customValues[field.id],
                (next) => {
                  addForm.setCustomField(field.id, next);
                  return Promise.resolve();
                },
                { projectId: place.projectId, members: projectMembers },
              )}
            >
              <CustomFieldValue field={field} value={form.customValues[field.id]} users={users} colors={colors} />
            </PropRow>
          ))}
        </View>

        <TaskSection
          title={t('描述')}
          colors={colors}
          action={content ? <SectionButton icon={SquarePen} label={t('编辑描述')} colors={colors} onPress={openContent} /> : undefined}
        >
          {content
            ? (
              <View style={styles.preview}>
                {preview
                  ? <DraftPreview blocks={preview} colors={colors} onPress={openContent} />
                  : <ActivityIndicator color={colors.text3} />}
              </View>
            )
            : <AddRow icon={AlignLeft} label={t('添加描述')} colors={colors} onPress={openContent} />}
        </TaskSection>

        <TaskSection title={t('子任务')} count={subtasks.length} colors={colors}>
          {subtasks.map((item, index) => (
            <View key={item.key}>
              {index > 0 && <RowSeparator left={SUBTASK_INDENT} colors={colors} />}
              <SubtaskRow subtask={item} users={users} colors={colors} onPress={() => pickers.pressSubtask(item)} />
            </View>
          ))}
          {subtasks.length > 0 && <RowSeparator left={SUBTASK_INDENT} colors={colors} />}
          <SubtaskInput colors={colors} onAdd={addForm.addSubtask} />
        </TaskSection>
      </KeyboardAwareScrollView>
      {pickers.element}
      {fieldEditor.sheets}
      {aiOpen && <TaskAiSheet colors={colors} onClose={() => setAiOpen(false)} />}
    </View>
  );
}

function Unset({ colors }: { colors: Colors }) {
  return <PropText muted colors={colors}>{t('未设置')}</PropText>;
}

/** 一条待添加的子任务：名称、计划时间，负责人头像；点按弹出菜单 */
function SubtaskRow({ subtask, users, colors, onPress }: {
  subtask: DraftSubtask; users: Record<number, WebUser>; colors: Colors; onPress: () => void;
}) {
  const owner = subtask.owner ? users[subtask.owner] : undefined;
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.subtask, down && { backgroundColor: colors.fillPressed }]}>
      <View style={[styles.check, { borderColor: colors.text4 }]} />
      <View style={styles.subtaskMain}>
        <Text style={[typography.callout, { color: colors.text }]} numberOfLines={2}>{subtask.name}</Text>
        {subtask.end > 0 && (
          <Text style={[typography.caption, { color: colors.text3 }]}>{`${formatDay(subtask.end)} ${formatTime(subtask.end)}`}</Text>
        )}
      </View>
      {!!subtask.owner && <UserAvatar uri={owner?.userimg} name={owner?.nickname ?? ''} size={20} />}
    </Pressable>
  );
}

/** 描述预览：点内容去编辑；太长先折叠 */
function DraftPreview({ blocks, colors, onPress }: { blocks: Block[]; colors: Colors; onPress: () => void }) {
  const [height, setHeight] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const collapsible = height > PREVIEW_MAX;
  return (
    <>
      <Pressable onPress={onPress} style={collapsible && !expanded && { maxHeight: PREVIEW_MAX, overflow: 'hidden' }}>
        {/* 折叠后量到的高度会被截短，只认量到过的最大值（内容变了会重新挂载） */}
        <View pointerEvents="none" onLayout={(event) => setHeight(Math.max(height, event.nativeEvent.layout.height))}>
          <RichBlocks blocks={blocks} tone={descriptionTone(colors)} />
        </View>
      </Pressable>
      {collapsible && (
        <Pressable
          hitSlop={8}
          onPress={() => setExpanded(!expanded)}
          style={({ pressed: down }) => [styles.toggle, down && { opacity: pressed.iconOpacity }]}
        >
          <Text style={[typography.subhead, styles.toggleText, { color: colors.primaryText }]}>{t(expanded ? '收起' : '展开')}</Text>
        </Pressable>
      )}
    </>
  );
}

/** 输入名称回车添加，清空后接着输入 */
function SubtaskInput({ colors, onAdd }: { colors: Colors; onAdd: (name: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <View style={styles.subtask}>
      <Icon icon={ListPlus} color={colors.primaryText} size={22} />
      <LineInput
        value={value}
        onChangeText={setValue}
        placeholder={t('添加子任务')}
        placeholderTextColor={colors.text4}
        selectionColor={colors.primary}
        returnKeyType="next"
        submitBehavior="submit"
        maxLength={NAME_MAX}
        onSubmitEditing={() => {
          if (!value.trim()) return;
          onAdd(value.trim());
          setValue('');
        }}
        style={[inputTypography.callout, styles.subtaskInput, { color: colors.text }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  submit: { minWidth: 56, height: 30, marginRight: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  submitText: { fontWeight: '600' },
  hero: { paddingHorizontal: spacing.page, paddingTop: spacing.lg, paddingBottom: spacing.sm },
  place: { flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: '100%' },
  placeText: { flexShrink: 1 },
  name: { padding: 0, margin: 0, textAlignVertical: 'top' },
  heroRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  nameFlex: { flex: 1 },
  /** 与名称第一行垂直居中 */
  ai: { width: 32, height: 32, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center', marginTop: (typography.title1.lineHeight! - 32) / 2 },
  templates: { gap: spacing.sm, paddingHorizontal: spacing.page, paddingTop: spacing.md },
  props: { paddingVertical: spacing.sm },
  preview: { paddingHorizontal: spacing.page, paddingBottom: spacing.sm },
  toggle: { alignItems: 'center', paddingTop: spacing.sm },
  toggleText: { fontWeight: '600' },
  subtask: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: size.rowSingle, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5 },
  subtaskMain: { flex: 1, gap: 2 },
  subtaskInput: { flex: 1, paddingVertical: spacing.xs },
});
