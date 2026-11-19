import { Check, ChevronLeft, Plus, Search } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../ui/BottomSheet';
import { CheckMark } from '../../ui/Chip';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { LineInput } from '../../ui/LineInput';
import { inputTypography, pressed, radius, spacing, tagColors, typography, type Colors } from '../../ui/tokens';
import { taskApi, type TaskTag } from './api';
import { toastError, toastMsg } from './useTaskStatusMenu';

export const TAG_TEXTS = [
  '标签', '确定', '保存', '搜索标签', '暂无标签', '新建标签', '加载失败', '最多只能选择(*)个标签', '标签名称', '标签描述', '标签颜色',
  '请输入标签名称', '请输入标签描述', '使用示例标签', '多选', '全部保存成功',
] as const;

/** 一个任务最多几个标签（同网页） */
const TAG_LIMIT = 10;

type TagValue = { name: string; color: string };

/** 底色上的文字：亮底深字、暗底白字（同网页 colorUtils.isColorDark） */
function tagTextColor(background: string): string {
  const hex = background.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) || 0);
  return (r * 299 + g * 587 + b * 114) / 1000 < 128 ? tagColors.onDark : tagColors.onLight;
}

/** 标签胶囊：标签颜色为底；medium 用于选标签列表（同状态面板的标签大小），large 用于供挑选的示例标签 */
export function TagPill({ tag, size }: { tag: TagValue; size?: 'medium' | 'large' }) {
  const background = tag.color || tagColors.fallback;
  const text = size === 'medium' ? typography.callout : size === 'large' ? typography.subhead : typography.caption;
  return (
    <View style={[styles.pill, size && PILL_SIZES[size], { backgroundColor: background }]}>
      <Text style={[text, { color: tagTextColor(background) }]} numberOfLines={1}>{tag.name}</Text>
    </View>
  );
}

/**
 * 选任务标签：从项目标签里多选（最多 10 个，可搜索），确定后保存；可新建标签，建好自动选上
 */
export function TagSheet({ taskId, current, colors, onClose }: {
  taskId: number; current: TagValue[]; colors: Colors; onClose: () => void;
}) {
  const [tags, setTags] = useState<TaskTag[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<TagValue[]>(current);
  const [keyword, setKeyword] = useState('');
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    taskApi.tags(taskId).then(setTags).catch(() => setFailed(true));
  }, [taskId]);

  // 任务上已有、项目里却没有（已被删掉）的标签也列出来，可以取消
  const list = useMemo(() => {
    if (!tags) return null;
    const all = [...current.filter((tag) => !tags.some((item) => item.name === tag.name)).map((tag) => ({ ...tag, desc: '' })), ...tags];
    const key = keyword.trim().toLowerCase();
    return key ? all.filter((tag) => `${tag.name} ${tag.desc}`.toLowerCase().includes(key)) : all;
  }, [tags, current, keyword]);

  const isSelected = (name: string) => selected.some((tag) => tag.name === name);

  const toggle = (tag: TagValue) => {
    if (isSelected(tag.name)) {
      setSelected(selected.filter((item) => item.name !== tag.name));
    } else if (selected.length >= TAG_LIMIT) {
      showToast({ message: t('最多只能选择(*)个标签', TAG_LIMIT), type: 'error' });
    } else {
      setSelected([...selected, { name: tag.name, color: tag.color }]);
    }
  };

  const submit = (close: () => void) => {
    setSaving(true);
    taskApi.setTags(taskId, selected)
      .then((res) => {
        toastMsg(res);
        close();
      }, toastError)
      .finally(() => setSaving(false));
  };

  if (creating) {
    return (
      <TagCreateSheet
        taskId={taskId}
        colors={colors}
        onBack={() => setCreating(false)}
        onSaved={(created) => {
          setTags((prev) => [...created, ...(prev ?? []).filter((tag) => !created.some((item) => item.name === tag.name))]);
          setSelected((prev) => [
            ...prev,
            ...created.filter((tag) => !prev.some((item) => item.name === tag.name)).map(({ name, color }) => ({ name, color })),
          ].slice(0, TAG_LIMIT));
          setCreating(false);
        }}
      />
    );
  }

  return (
    <BottomSheet
      title={t('标签')}
      fill
      list
      onClose={onClose}
      right={({ close }) => (
        <Pressable disabled={saving} onPress={() => submit(close)} hitSlop={8}>
          {saving
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Text style={[typography.callout, styles.action, { color: colors.primaryText }]}>{t('确定')}</Text>}
        </Pressable>
      )}
    >
      {({ bottom }) => (
      <View style={styles.fill}>
        <View style={[styles.search, { backgroundColor: colors.fill }]}>
          <Icon icon={Search} color={colors.text3} size={16} />
          <LineInput
            value={keyword}
            onChangeText={setKeyword}
            placeholder={t('搜索标签')}
            placeholderTextColor={colors.text4}
            style={[inputTypography.body, styles.searchInput, { color: colors.text }]}
          />
        </View>
        <Pressable onPress={() => setCreating(true)} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
          <View style={[styles.addIcon, { backgroundColor: colors.primarySoft }]}>
            <Icon icon={Plus} color={colors.primaryText} size={16} />
          </View>
          <Text style={[typography.body, styles.flex, { color: colors.primaryText }]}>{t('新建标签')}</Text>
        </Pressable>
        {!list && !failed && <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
        {failed && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>}
        {list?.length === 0 && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('暂无标签')}</Text>}
        {!!list?.length && (
          <FlatList
            data={list}
            keyExtractor={(tag) => tag.name}
            keyboardShouldPersistTaps="handled"
            style={styles.fill}
            contentContainerStyle={{ paddingBottom: bottom }}
            renderItem={({ item }) => (
              <Pressable onPress={() => toggle(item)} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
                <View style={styles.flex}>
                  <View style={styles.pillRow}><TagPill tag={item} size="medium" /></View>
                  {!!item.desc && <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={1}>{item.desc}</Text>}
                </View>
                <CheckMark checked={isSelected(item.name)} colors={colors} />
              </Pressable>
            )}
          />
        )}
      </View>
      )}
    </BottomSheet>
  );
}

/** 新建项目标签：名称、描述、颜色；可点示例标签填入，或多选示例标签一次建好几个 */
function TagCreateSheet({ taskId, colors, onBack, onSaved }: {
  taskId: number; colors: Colors; onBack: () => void; onSaved: (tags: TaskTag[]) => void;
}) {
  const [tag, setTag] = useState<TaskTag>({ name: '', desc: '', color: tagColors.palette[0] });
  const [examples, setExamples] = useState<TaskTag[]>([]);
  const [multiple, setMultiple] = useState(false);
  const [picked, setPicked] = useState<TaskTag[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    taskApi.exampleTags().then(setExamples).catch(() => {});
  }, []);

  const pickExample = (item: TaskTag) => {
    if (!multiple) {
      setTag(item);
      return;
    }
    setPicked((prev) => (prev.includes(item) ? prev.filter((entry) => entry !== item) : [...prev, item]));
  };

  const ready = multiple ? picked.length > 0 : !!tag.name.trim();

  const save = () => {
    const batch = multiple ? picked : [{ ...tag, name: tag.name.trim(), desc: tag.desc.trim() }];
    setSaving(true);
    Promise.all(batch.map((item) => taskApi.saveTag(taskId, item)))
      .then((results) => {
        toastMsg({ msg: results.length === 1 ? results[0].msg : t('全部保存成功') });
        onSaved(results.map((result) => result.tag));
      }, toastError)
      .finally(() => setSaving(false));
  };

  const field = (key: 'name' | 'desc', placeholder: string) => (
    <LineInput
      value={tag[key]}
      onChangeText={(text) => setTag({ ...tag, [key]: text })}
      editable={!multiple}
      placeholder={placeholder}
      placeholderTextColor={colors.text4}
      selectionColor={colors.primary}
      style={[inputTypography.body, styles.input, { backgroundColor: colors.fill, color: multiple ? colors.text4 : colors.text }]}
    />
  );

  return (
    <BottomSheet
      title={t('新建标签')}
      fill
      onClose={onBack}
      left={(
        <Pressable onPress={onBack} hitSlop={10} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
          <Icon icon={ChevronLeft} color={colors.text2} size={24} />
        </Pressable>
      )}
      right={(
        <Pressable disabled={!ready || saving} onPress={save} hitSlop={8}>
          {saving
            ? <ActivityIndicator size="small" color={colors.primary} />
            : (
              <Text style={[typography.callout, styles.action, { color: ready ? colors.primaryText : colors.text4 }]}>
                {multiple && picked.length > 0 ? `${t('保存')} (${picked.length})` : t('保存')}
              </Text>
            )}
        </Pressable>
      )}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={[typography.footnote, styles.label, { color: colors.text3 }]}>{t('标签名称')}</Text>
        {field('name', t('请输入标签名称'))}
        <Text style={[typography.footnote, styles.label, { color: colors.text3 }]}>{t('标签描述')}</Text>
        {field('desc', t('请输入标签描述'))}
        <Text style={[typography.footnote, styles.label, { color: colors.text3 }]}>{t('标签颜色')}</Text>
        <View style={styles.swatches}>
          {tagColors.palette.map((color) => (
            <Pressable
              key={color}
              disabled={multiple}
              onPress={() => setTag({ ...tag, color })}
              style={[styles.swatch, { backgroundColor: color, opacity: multiple ? 0.4 : 1 }]}
            >
              {tag.color.toUpperCase() === color && <Icon icon={Check} color={tagTextColor(color)} size={16} />}
            </Pressable>
          ))}
        </View>
        {examples.length > 0 && (
          <>
            <View style={styles.exampleHeader}>
              <Text style={[typography.footnote, styles.flex, { color: colors.text3 }]}>{t('使用示例标签')}</Text>
              <Pressable
                hitSlop={8}
                onPress={() => {
                  setMultiple(!multiple);
                  setPicked([]);
                }}
                style={styles.multiple}
              >
                <CheckMark checked={multiple} colors={colors} />
                <Text style={[typography.footnote, { color: colors.text2 }]}>{t('多选')}</Text>
              </Pressable>
            </View>
            <View style={styles.examples}>
              {examples.map((item) => (
                <Pressable
                  key={item.name}
                  onPress={() => pickExample(item)}
                  style={({ pressed: down }) => [
                    styles.example,
                    { borderColor: (multiple ? picked.includes(item) : tag.name === item.name) ? colors.primary : 'transparent' },
                    down && { opacity: pressed.iconOpacity },
                  ]}
                >
                  <TagPill tag={item} size="large" />
                </Pressable>
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1 },
  action: { fontWeight: '600' },
  body: { paddingBottom: spacing.md, gap: spacing.sm },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 36, marginHorizontal: spacing.page, marginBottom: spacing.xs,
    paddingHorizontal: spacing.md, borderRadius: radius.block,
  },
  searchInput: { flex: 1, paddingVertical: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.page + spacing.xs, paddingVertical: spacing.sm },
  addIcon: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  pillRow: { flexDirection: 'row', marginBottom: spacing.xs },
  pill: { maxWidth: 240, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill },
  placeholder: { paddingVertical: spacing.xxl, textAlign: 'center', alignSelf: 'center' },
  label: { marginHorizontal: spacing.page + spacing.xs, marginTop: spacing.xs },
  input: { marginHorizontal: spacing.page, height: 40, paddingHorizontal: spacing.md, paddingVertical: 0, borderRadius: radius.block },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginHorizontal: spacing.page },
  swatch: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  exampleHeader: { flexDirection: 'row', alignItems: 'center', marginHorizontal: spacing.page + spacing.xs, marginTop: spacing.sm },
  multiple: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  examples: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginHorizontal: spacing.page },
  example: { padding: 2, borderRadius: radius.pill, borderWidth: 1.5 },
});

const PILL_SIZES = StyleSheet.create({
  medium: { height: 28, justifyContent: 'center', paddingVertical: 0 },
  large: { height: 32, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: 0 },
});
