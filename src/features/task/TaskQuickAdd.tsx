import { router } from 'expo-router';
import { CalendarClock, ChevronDown, Flag, Folder, ListChecks, Maximize2, Sparkles, SquarePen, UserRound } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../ui/BottomSheet';
import { SheetAction } from '../../ui/SheetForm';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { inputTypography, pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { RichBlocks } from '../dialog/message/RichText';
import { formatDay, formatTime } from '../dialog/parts';
import { addForm, canSubmit, isAddDirty, NAME_MAX, plainHtml, plainText, submitTaskAdd, useAddForm, useContentPreview } from './addForm';
import { ADD_PICKER_TEXTS, useAddPickers } from './AddPickers';
import { taskApi, type CustomField } from './api';
import { confirmDialog } from '../../ui/Dialog';
import { toastFailure } from './confirm';
import { resolveCustomFieldIcon } from './customFieldIcons';
import {
  CUSTOM_FIELD_TEXTS,
  formatCustomFieldNumber,
  getCachedCustomFieldUser,
  isCustomFieldEmpty,
  resolveCustomFieldOptions,
  satisfiesCustomFieldRequired,
  useCustomFieldEditor,
} from './CustomFieldEditors';
import type { WebUser } from '../dialog/message/types';
import { descriptionTone } from './TaskDescription';
import { TASK_AI_TEXTS, TaskAiSheet } from './TaskAiSheet';
import { AvatarStack } from './TaskSection';

export const QUICK_ADD_TEXTS = [
  ...ADD_PICKER_TEXTS, ...TASK_AI_TEXTS, ...CUSTOM_FIELD_TEXTS,
  '新建任务', '创建', '全屏', '任务名称', '添加描述', '编辑描述', '[owner_self].我', '负责人', '计划时间', '优先级', '暂无项目', '加载失败', '添加成功', '查看', '子任务',
  '确定要放弃新建任务吗？', '放弃',
] as const;

const AI_BUTTON = 32;
const CHIP = 32;
const BAR = 36;

/** 描述最多显示几行，超出在框内滚动 */
const DESC_LINES = 6;
const DESC_MAX = typography.callout.lineHeight! * DESC_LINES + 4;

/**
 * 半屏快速添加任务（会话里消息的「新任务」、网页的「添加任务」）：顶栏左「取消」、右「创建」；
 * 名称、描述（只有文字时直接改；带格式的只预览，点按去描述编辑页，同会话输入栏里带格式的草稿）、负责人 / 优先级 / 时间，
 * 名称右侧 ✨ 为 AI 生成（同网页）；底栏左边项目 / 列表胶囊，右边圆形「全屏」进整页（/task-add，表单原样带过去）；
 * AI 生成了子任务时多一个「子任务」胶囊，点按展开到整页去改。调用前先 startTaskAdd
 */
export function TaskQuickAdd({ colors, onClose, onExpand }: {
  colors: Colors; onClose: () => void;
  /** 「全屏」进整页，默认压入整页再收起弹窗；弹窗本身是一页时（/task-quick-add）由它换成整页 */
  onExpand?: () => void;
}) {
  useTranslations(QUICK_ADD_TEXTS);
  const form = useAddForm();
  const pickers = useAddPickers(colors);
  const fieldEditor = useCustomFieldEditor({ language: form.init?.language ?? 'zh-Hans', colors });
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const descInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [saving, setSaving] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  // 只有段落与换行的描述当文字改；自己输入的不再反推（免得光标跳），别处换了描述（默认模板、描述编辑页）才重新取文字
  const plain = plainText(form.content);
  const [desc, setDesc] = useState(() => plain ?? '');
  const typed = useRef(form.content);
  const descEditable = plain !== null;
  const preview = useContentPreview(descEditable ? '' : form.content);
  useEffect(() => {
    if (form.content === typed.current) return;
    typed.current = form.content;
    setDesc(plainText(form.content) ?? '');
  }, [form.content]);
  const openContent = () => router.push({ pathname: '/task-content', params: { id: 0 } });

  // 打开即聚焦名称，键盘与弹窗一起升起（弹窗收页面键盘在 layout effect，早于这里）；描述从开头显示（Android 默认光标在末尾，会滚到最后）
  useEffect(() => {
    descInput.current?.setSelection(0, 0);
    nameInput.current?.focus();
  }, []);

  const beforeClose = () => (isAddDirty(addForm.get())
    ? confirmDialog({ title: t('确定要放弃新建任务吗？'), okText: t('放弃'), okStyle: 'destructive' })
    : Promise.resolve());

  const expand = onExpand ?? (() => {
    router.push('/task-add');
    onClose();
  });

  const { init, place } = form;
  const valid = canSubmit(form) && !saving;
  const users: Record<number, WebUser> = Object.fromEntries([
    ...(init?.self ?? []),
    ...(form.members?.list ?? []),
    ...(form.customFields?.users ?? []),
  ].map((user) => [user.userid, user]));
  const requiredFields = place && form.customFields?.projectId === place.projectId
    ? form.customFields.list.filter((field) => field.required)
    : [];
  const projectMembers = place && form.members?.projectId === place.projectId ? form.members.list : undefined;

  const ownerLabel = () => {
    const [first] = form.owners;
    const name = first === init?.userId ? t('[owner_self].我') : users[first]?.nickname ?? '';
    return form.owners.length > 1 ? `${name} +${form.owners.length - 1}` : name;
  };

  const submit = (close: () => void) => {
    setSaving(true);
    submitTaskAdd(pickers.checkConflicts)
      .then(({ msg, id }) => {
        showToast({ message: msg || t('添加成功'), type: 'success', duration: 5000 }, { label: t('查看'), onPress: () => taskApi.open(id).catch(() => {}) });
        close();
      })
      .catch(toastFailure)
      .finally(() => setSaving(false));
  };

  const message = form.status === 'failed' ? form.error || t('加载失败') : init ? t('暂无项目') : '';
  // 名称、描述先出来，加载中只占住胶囊与底栏的位置，弹窗打开后高度不跳
  const placeholder = (
    <View style={styles.placeholder}>
      {message ? <Text style={[typography.subhead, { color: colors.text3 }]}>{message}</Text> : <ActivityIndicator color={colors.text3} />}
    </View>
  );

  return (
    <BottomSheet
      title={t('新建任务')}
      onClose={onClose}
      beforeClose={beforeClose}
      right={({ close }) => <SheetAction label={t('创建')} disabled={!init || !place || !valid} busy={saving} colors={colors} onPress={() => submit(close)} />}
      overlay={(
        <>
          {pickers.element}
          {fieldEditor.sheets}
          {aiOpen && <TaskAiSheet colors={colors} onClose={() => setAiOpen(false)} />}
        </>
      )}
    >
      <>
        <View style={styles.form}>
          <View style={init?.ai && styles.nameRow}>
            <TextInput
              ref={nameInput}
              value={form.name}
              onChangeText={(text) => {
                // 回车跳到描述（名称不换行）
                if (text.includes('\n')) {
                  if (descEditable) descInput.current?.focus();
                  else nameInput.current?.blur();
                }
                addForm.update({ name: text.replace(/\n/g, ' ') });
              }}
              multiline
              submitBehavior="submit"
              returnKeyType="next"
              maxLength={NAME_MAX}
              placeholder={t('任务名称')}
              placeholderTextColor={colors.text4}
              selectionColor={colors.primary}
              style={[inputTypography.body, typography.title1, styles.name, init?.ai && styles.nameFlex, { color: colors.text }]}
            />
            {init?.ai && (
              <Pressable onPress={() => setAiOpen(true)} hitSlop={8} accessibilityLabel={t('AI 生成')} style={({ pressed: down }) => [styles.ai, down && { backgroundColor: colors.fill }]}>
                <Icon icon={Sparkles} color={colors.text3} size={20} />
              </Pressable>
            )}
          </View>
          {descEditable
            ? (
              <TextInput
                ref={descInput}
                value={desc}
                onChangeText={(text) => {
                  setDesc(text);
                  // 没改过（还是带入的原文）时保留原 HTML
                  typed.current = text === (plainText(form.initialContent) ?? '') ? form.initialContent : plainHtml(text);
                  addForm.update({ content: typed.current });
                }}
                multiline
                scrollEnabled
                placeholder={t('添加描述')}
                placeholderTextColor={colors.text4}
                selectionColor={colors.primary}
                style={[inputTypography.callout, styles.desc, { color: colors.text2, maxHeight: DESC_MAX }]}
              />
            )
            : (
              <View style={styles.richDesc}>
                <ScrollView style={{ maxHeight: DESC_MAX }} nestedScrollEnabled>
                  <Pressable onPress={openContent}>
                    {preview
                      ? <View pointerEvents="none"><RichBlocks blocks={preview} tone={descriptionTone(colors)} compact /></View>
                      : <ActivityIndicator style={styles.richLoading} color={colors.text3} />}
                  </Pressable>
                </ScrollView>
                <Pressable onPress={openContent} hitSlop={8} style={({ pressed: down }) => [styles.richEdit, down && { opacity: pressed.iconOpacity }]}>
                  <Icon icon={SquarePen} color={colors.primaryText} size={14} />
                  <Text style={[typography.footnote, { color: colors.primaryText }]}>{t('编辑描述')}</Text>
                </Pressable>
              </View>
            )}
          {init && place && (
            <View style={styles.chips}>
              <PropChip colors={colors} onPress={() => pickers.open('owners')} muted={form.owners.length === 0}>
                {form.owners.length > 0 ? <AvatarStack ids={form.owners} users={users} max={3} /> : <Icon icon={UserRound} color={colors.text3} size={16} />}
                <ChipText muted={form.owners.length === 0} colors={colors}>{form.owners.length > 0 ? ownerLabel() : t('负责人')}</ChipText>
              </PropChip>
              {form.priorities.length > 0 && (
                <PropChip colors={colors} onPress={pickers.pressPriority} muted={!form.priority}>
                  {form.priority
                    ? <View style={[styles.dot, { backgroundColor: form.priority.color }]} />
                    : <Icon icon={Flag} color={colors.text3} size={16} />}
                  <ChipText muted={!form.priority} colors={colors}>{form.priority?.name ?? t('优先级')}</ChipText>
                </PropChip>
              )}
              <PropChip colors={colors} onPress={pickers.pressTime} muted={!(form.times.end > 0)}>
                <Icon icon={CalendarClock} color={colors.text3} size={16} />
                <ChipText muted={!(form.times.end > 0)} colors={colors}>
                  {form.times.end > 0 ? `${formatDay(form.times.end)} ${formatTime(form.times.end)}` : t('计划时间')}
                </ChipText>
              </PropChip>
              {form.subtasks.length > 0 && (
                <PropChip colors={colors} onPress={expand} muted={false}>
                  <Icon icon={ListChecks} color={colors.text3} size={16} />
                  <ChipText muted={false} colors={colors}>{`${t('子任务')} ${form.subtasks.length}`}</ChipText>
                </PropChip>
              )}
              {requiredFields.map((field) => {
                const value = form.customValues[field.id];
                const filled = satisfiesCustomFieldRequired(field, value);
                return (
                  <PropChip
                    key={field.id}
                    colors={colors}
                    muted={!filled}
                    danger={!filled}
                    onPress={() => fieldEditor.edit(
                      field,
                      value,
                      (next) => {
                        addForm.setCustomField(field.id, next);
                        return Promise.resolve();
                      },
                      { projectId: place.projectId, members: projectMembers },
                    )}
                  >
                    <Icon icon={resolveCustomFieldIcon(field)} color={filled ? colors.text3 : colors.danger} size={15} />
                    <ChipText muted={!filled} colors={colors}>
                      {filled ? formatChipValue(field, value, users) : `${field.name} *`}
                    </ChipText>
                  </PropChip>
                );
              })}
            </View>
          )}
        </View>
        {!init || !place ? placeholder : (
          <View style={styles.bar}>
            <Pressable onPress={() => pickers.open('place')} style={({ pressed: down }) => [styles.place, { backgroundColor: down ? colors.fillPressed : colors.fill }]}>
              <Icon icon={Folder} color={colors.text3} size={16} />
              <Text style={[typography.subhead, styles.placeText, { color: colors.text2 }]} numberOfLines={1}>
                <Text style={{ color: colors.text, fontWeight: '600' }}>{place.projectName}</Text>
                <Text style={{ color: colors.text3 }}>{'  /  '}</Text>
                {place.columnName}
              </Text>
              <Icon icon={ChevronDown} color={colors.text3} size={14} />
            </Pressable>
            <Pressable onPress={expand} hitSlop={6} accessibilityLabel={t('全屏')} style={({ pressed: down }) => [styles.expand, { backgroundColor: down ? colors.fillPressed : colors.fill }]}>
              <Icon icon={Maximize2} color={colors.text2} size={16} />
            </Pressable>
          </View>
        )}
      </>
    </BottomSheet>
  );
}

function formatChipValue(field: CustomField, value: unknown, users: Record<number, WebUser>): string {
  if (isCustomFieldEmpty(field, value)) return field.name;
  if (field.type === 'select' || field.type === 'multi_select') {
    const labels = resolveCustomFieldOptions(field, value).map((opt) => opt.label);
    return labels.length > 0 ? labels.join(', ') : field.name;
  }
  if (field.type === 'number') return formatCustomFieldNumber(field, value) || field.name;
  if (field.type === 'checkbox') return value === true ? `${field.name}: ${t('是')}` : field.name;
  if (field.type === 'user') {
    const ids = (Array.isArray(value) ? value : [value]).map(Number).filter((id) => id > 0);
    if (ids.length === 0) return field.name;
    const first = (users[ids[0]] ?? getCachedCustomFieldUser(ids[0]))?.nickname || `#${ids[0]}`;
    return ids.length > 1 ? `${first} +${ids.length - 1}` : first;
  }
  return String(value);
}

/** 属性胶囊 */
function PropChip({ colors, muted, danger, onPress, children }: {
  colors: Colors; muted: boolean; danger?: boolean; onPress: () => void; children: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed: down }) => [
        styles.chip,
        muted ? { borderColor: danger ? colors.danger : colors.separator, borderWidth: 1 } : { backgroundColor: colors.fill },
        down && { opacity: pressed.iconOpacity },
      ]}
    >
      {children}
    </Pressable>
  );
}

function ChipText({ muted, colors, children }: { muted: boolean; colors: Colors; children: ReactNode }) {
  return <Text style={[typography.subhead, styles.chipText, { color: muted ? colors.text3 : colors.text }]} numberOfLines={1}>{children}</Text>;
}

const styles = StyleSheet.create({
  /** 胶囊行加底栏的高度 */
  placeholder: { height: spacing.md + CHIP + spacing.md + BAR, alignItems: 'center', justifyContent: 'center' },
  form: { paddingHorizontal: spacing.page, gap: spacing.sm },
  name: { padding: 0, margin: 0, paddingTop: spacing.xs, paddingBottom: spacing.sm, textAlignVertical: 'top' },
  nameRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  nameFlex: { flex: 1 },
  /** 与名称第一行垂直居中（名称上方有 paddingTop） */
  ai: { width: AI_BUTTON, height: AI_BUTTON, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center', marginTop: spacing.xs + (typography.title1.lineHeight! - AI_BUTTON) / 2 },
  desc: { padding: 0, margin: 0, textAlignVertical: 'top', lineHeight: typography.callout.lineHeight },
  /** 预览与「编辑描述」之间；「编辑描述」下方不留白，与胶囊的间距同纯文字描述 */
  richDesc: { gap: spacing.md },
  richLoading: { alignSelf: 'flex-start', paddingVertical: spacing.xs },
  richEdit: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingTop: spacing.lg, paddingBottom: spacing.md },
  chip: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs + 2, height: CHIP, maxWidth: 200, paddingHorizontal: spacing.md, borderRadius: radius.pill },
  chipText: { flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, paddingHorizontal: spacing.page },
  /** 项目 / 列表胶囊：与右边全屏按钮同高，项目名长时列表名先省略 */
  place: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs + 2, height: BAR, paddingLeft: spacing.md, paddingRight: spacing.sm + 2, borderRadius: radius.pill },
  placeText: { flexShrink: 1 },
  expand: { width: BAR, height: BAR, borderRadius: BAR / 2, alignItems: 'center', justifyContent: 'center' },
});
