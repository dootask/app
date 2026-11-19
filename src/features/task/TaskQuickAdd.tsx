import { router } from 'expo-router';
import { ArrowUp, CalendarClock, ChevronDown, Flag, ListChecks, Maximize2, Sparkles, SquarePen, UserRound, X } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { inputTypography, pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { RichBlocks } from '../dialog/message/RichText';
import { formatDay, formatTime } from '../dialog/parts';
import { addForm, canSubmit, isAddDirty, NAME_MAX, plainHtml, plainText, submitTaskAdd, useAddForm, useContentPreview } from './addForm';
import { ADD_PICKER_TEXTS, useAddPickers } from './AddPickers';
import { taskApi } from './api';
import { confirmDialog } from '../../ui/Dialog';
import { toastFailure } from './confirm';
import { descriptionTone } from './TaskDescription';
import { TASK_AI_TEXTS, TaskAiSheet } from './TaskAiSheet';
import { AvatarStack } from './TaskSection';

export const QUICK_ADD_TEXTS = [
  ...ADD_PICKER_TEXTS, ...TASK_AI_TEXTS,
  '新建任务', '任务名称', '添加描述', '编辑描述', '[owner_self].我', '负责人', '计划时间', '优先级', '暂无项目', '加载失败', '添加成功', '查看', '子任务',
  '确定要放弃新建任务吗？', '放弃',
] as const;

const AI_BUTTON = 32;

/** 描述最多显示几行，超出在框内滚动 */
const DESC_LINES = 6;
const DESC_MAX = typography.callout.lineHeight! * DESC_LINES + 4;

/**
 * 半屏快速添加任务（会话里消息的「新任务」）：顶栏左关闭、右「展开」进整页（/task-add，表单原样带过去）；
 * 名称、描述（只有文字时直接改；带格式的只预览，点按去描述编辑页，同会话输入栏里带格式的草稿）、负责人 / 时间 / 优先级，
 * 名称右侧 ✨ 为 AI 生成（同网页），底栏选项目与列表、创建；AI 生成了子任务时多一个「子任务」胶囊，点按展开到整页去改。调用前先 startTaskAdd
 */
export function TaskQuickAdd({ colors, onClose }: { colors: Colors; onClose: () => void }) {
  useTranslations(QUICK_ADD_TEXTS);
  const form = useAddForm();
  const pickers = useAddPickers(colors);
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

  // 弹窗打开时会先收起键盘，之后再聚焦名称；描述从开头显示（Android 默认光标在末尾，会滚到最后）
  useEffect(() => {
    const timer = setTimeout(() => {
      descInput.current?.setSelection(0, 0);
      nameInput.current?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, []);

  const beforeClose = () => (isAddDirty(addForm.get())
    ? confirmDialog({ title: t('确定要放弃新建任务吗？'), okText: t('放弃'), okStyle: 'destructive' })
    : Promise.resolve());

  const expand = () => {
    router.push('/task-add');
    onClose();
  };

  const { init, place } = form;
  const valid = canSubmit(form) && !saving;
  const users = Object.fromEntries([...(init?.self ?? []), ...(form.members?.list ?? [])].map((user) => [user.userid, user]));

  const ownerLabel = () => {
    const [first] = form.owners;
    const name = first === init?.userId ? t('[owner_self].我') : users[first]?.nickname ?? '';
    return form.owners.length > 1 ? `${name} +${form.owners.length - 1}` : name;
  };

  const message = form.status === 'failed' ? t('加载失败') : init ? t('暂无项目') : '';
  const placeholder = (
    <View style={styles.placeholder}>
      {message ? <Text style={[typography.subhead, { color: colors.text3 }]}>{message}</Text> : <ActivityIndicator color={colors.text3} />}
    </View>
  );

  return (
    <>
      <BottomSheet
        title={t('新建任务')}
        onClose={onClose}
        beforeClose={beforeClose}
        left={({ dismiss }) => <HeadButton icon={X} colors={colors} onPress={dismiss} />}
        // 加载中右侧留空（不给 right 会显示默认的 ×）
        right={init && place ? <HeadButton icon={Maximize2} colors={colors} onPress={expand} /> : <View />}
      >
        {({ close }) => {
          if (!init || !place) return placeholder;
          const submit = () => {
            if (!valid) return;
            setSaving(true);
            submitTaskAdd(pickers.checkConflicts)
              .then(({ msg, id }) => {
                showToast({ message: msg || t('添加成功'), type: 'success', duration: 5000 }, { label: t('查看'), onPress: () => taskApi.open(id).catch(() => {}) });
                close();
              })
              .catch(toastFailure)
              .finally(() => setSaving(false));
          };
          return (
            <>
              <View style={styles.form}>
                <View style={init.ai && styles.nameRow}>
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
                    style={[inputTypography.body, typography.title1, styles.name, init.ai && styles.nameFlex, { color: colors.text }]}
                  />
                  {init.ai && (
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
                <View style={styles.chips}>
                  <PropChip colors={colors} onPress={() => pickers.open('owners')} muted={form.owners.length === 0}>
                    {form.owners.length > 0 ? <AvatarStack ids={form.owners} users={users} max={3} /> : <Icon icon={UserRound} color={colors.text3} size={16} />}
                    <ChipText muted={form.owners.length === 0} colors={colors}>{form.owners.length > 0 ? ownerLabel() : t('负责人')}</ChipText>
                  </PropChip>
                  <PropChip colors={colors} onPress={pickers.pressTime} muted={!(form.times.end > 0)}>
                    <Icon icon={CalendarClock} color={colors.text3} size={16} />
                    <ChipText muted={!(form.times.end > 0)} colors={colors}>
                      {form.times.end > 0 ? `${formatDay(form.times.end)} ${formatTime(form.times.end)}` : t('计划时间')}
                    </ChipText>
                  </PropChip>
                  {form.priorities.length > 0 && (
                    <PropChip colors={colors} onPress={pickers.pressPriority} muted={!form.priority}>
                      {form.priority
                        ? <View style={[styles.dot, { backgroundColor: form.priority.color }]} />
                        : <Icon icon={Flag} color={colors.text3} size={16} />}
                      <ChipText muted={!form.priority} colors={colors}>{form.priority?.name ?? t('优先级')}</ChipText>
                    </PropChip>
                  )}
                  {form.subtasks.length > 0 && (
                    <PropChip colors={colors} onPress={expand} muted={false}>
                      <Icon icon={ListChecks} color={colors.text3} size={16} />
                      <ChipText muted={false} colors={colors}>{`${t('子任务')} ${form.subtasks.length}`}</ChipText>
                    </PropChip>
                  )}
                </View>
              </View>
              <View style={[styles.bar, { borderTopColor: colors.separator }]}>
                <Pressable onPress={() => pickers.open('place')} hitSlop={6} style={({ pressed: down }) => [styles.place, down && { opacity: pressed.iconOpacity }]}>
                  <Text style={[typography.subhead, styles.placeText, { color: colors.text2 }]} numberOfLines={1}>
                    <Text style={{ color: colors.text, fontWeight: '600' }}>{place.projectName}</Text>
                    <Text style={{ color: colors.text3 }}>{'  /  '}</Text>
                    {place.columnName}
                  </Text>
                  <Icon icon={ChevronDown} color={colors.text3} size={16} />
                </Pressable>
                <Pressable
                  disabled={!valid}
                  onPress={submit}
                  hitSlop={6}
                  style={({ pressed: down }) => [styles.send, { backgroundColor: valid || saving ? colors.primary : colors.fill, opacity: down ? 0.85 : 1 }]}
                >
                  {saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon icon={ArrowUp} color={valid ? '#FFFFFF' : colors.text4} size={20} />}
                </Pressable>
              </View>
            </>
          );
        }}
      </BottomSheet>
      {pickers.element}
      {aiOpen && <TaskAiSheet colors={colors} onClose={() => setAiOpen(false)} />}
    </>
  );
}

/** 顶栏两侧的圆形图标按钮（同弹窗默认的关闭按钮） */
function HeadButton({ icon, colors, onPress }: { icon: typeof X; colors: Colors; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} style={({ pressed: down }) => [styles.head, { backgroundColor: colors.fill }, down && { opacity: pressed.iconOpacity }]}>
      <Icon icon={icon} color={colors.text2} size={icon === X ? 18 : 16} />
    </Pressable>
  );
}

/** 属性胶囊 */
function PropChip({ colors, muted, onPress, children }: { colors: Colors; muted: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed: down }) => [
        styles.chip,
        muted ? { borderColor: colors.separator, borderWidth: 1 } : { backgroundColor: colors.fill },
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
  placeholder: { minHeight: 160, alignItems: 'center', justifyContent: 'center' },
  form: { paddingHorizontal: spacing.page, gap: spacing.sm },
  name: { padding: 0, margin: 0, paddingTop: spacing.xs, paddingBottom: spacing.sm, textAlignVertical: 'top' },
  nameRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  nameFlex: { flex: 1 },
  /** 与名称第一行垂直居中（名称上方有 paddingTop） */
  ai: { width: AI_BUTTON, height: AI_BUTTON, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center', marginTop: spacing.xs + (typography.title1.lineHeight! - AI_BUTTON) / 2 },
  desc: { padding: 0, margin: 0, textAlignVertical: 'top', lineHeight: typography.callout.lineHeight },
  richDesc: { gap: spacing.sm },
  richLoading: { alignSelf: 'flex-start', paddingVertical: spacing.xs },
  richEdit: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.xs, paddingVertical: spacing.xs },
  head: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingTop: spacing.sm, paddingBottom: spacing.md },
  chip: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs + 2, height: 32, maxWidth: 200, paddingHorizontal: spacing.md, borderRadius: radius.pill },
  chipText: { flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.page, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  place: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  placeText: { flexShrink: 1 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
