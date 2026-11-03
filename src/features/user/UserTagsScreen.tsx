import { router } from 'expo-router';
import { Pencil, ThumbsUp, Trash2 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { type Colors, inputTypography, pressed, radius, spacing, typography, useColors } from '../../ui/tokens';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { userApi, type UserTag } from './api';

const TEXTS = [
  '个性标签管理', '请输入个性标签', '添加', '当前共(*)个标签', '由(*)创建', '认可', '编辑', '删除', '删除标签', '确定要删除该标签吗？',
  '还没有个性标签，快来添加吧~', '完成', '取消', '操作失败', '加载失败',
] as const;

/** 标签名最长字数（与网页一致） */
const NAME_MAX = 20;

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * 个性标签管理（资料页进入）：添加、认可，自己建的或有权限的可改名、删除
 */
export function UserTagsScreen({ userid }: { userid: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [tags, setTags] = useState<UserTag[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState(false);
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  /** 正在操作的标签：选操作或改名 */
  const [acting, setActing] = useState<{ tag: UserTag; rename: boolean } | null>(null);
  /** 认可请求中的标签，防连点 */
  const [busy, setBusy] = useState<number[]>([]);

  const apply = ({ list, total: count }: { list: UserTag[]; total: number }) => {
    setTags(list);
    setTotal(count);
  };

  useEffect(() => {
    userApi.tags(userid).then(apply).catch(() => setError(true));
  }, [userid]);

  const name = draft.trim();
  const add = () => {
    if (!name || adding) return;
    setAdding(true);
    userApi.tagAdd(userid, name).then((result) => {
      apply(result);
      setDraft('');
    }).catch(failed).finally(() => setAdding(false));
  };
  const recognize = (tag: UserTag) => {
    if (busy.includes(tag.id)) return;
    setBusy((ids) => [...ids, tag.id]);
    userApi.tagRecognize(userid, tag.id).then(apply).catch(failed).finally(() => setBusy((ids) => ids.filter((id) => id !== tag.id)));
  };
  const remove = (tag: UserTag) => {
    Alert.alert(t('删除标签'), t('确定要删除该标签吗？'), [
      { text: t('取消'), style: 'cancel' },
      { text: t('删除'), style: 'destructive', onPress: () => userApi.tagDelete(userid, tag.id).then(apply).catch(failed) },
    ]);
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader title={t('个性标签管理')} colors={colors} onBack={() => router.back()} />
      <View style={[styles.composer, { backgroundColor: colors.surface, borderBottomColor: colors.separator }]}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={t('请输入个性标签')}
          placeholderTextColor={colors.text3}
          maxLength={NAME_MAX}
          returnKeyType="done"
          submitBehavior="submit"
          onSubmitEditing={add}
          style={[inputTypography.body, styles.input, { backgroundColor: colors.fill, color: colors.text }]}
        />
        <Pressable
          disabled={!name || adding}
          onPress={add}
          style={({ pressed: down }) => [styles.addButton, { backgroundColor: name ? colors.primary : colors.fill }, down && { opacity: pressed.iconOpacity }]}
        >
          {adding
            ? <ActivityIndicator color="#FFFFFF" />
            : <Text style={[typography.body, { color: name ? '#FFFFFF' : colors.text4 }]}>{t('添加')}</Text>}
        </Pressable>
      </View>

      {!tags ? (
        error
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />
      ) : (
        <FlatList
          data={tags}
          keyExtractor={(tag) => String(tag.id)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xxl }]}
          ListHeaderComponent={tags.length > 0 ? <Text style={[typography.footnote, styles.count, { color: colors.text3 }]}>{t('当前共(*)个标签', total)}</Text> : undefined}
          ListEmptyComponent={<Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('还没有个性标签，快来添加吧~')}</Text>}
          renderItem={({ item, index }) => (
            <TagRow
              tag={item}
              first={index === 0}
              last={index === tags.length - 1}
              busy={busy.includes(item.id)}
              colors={colors}
              onPress={item.canEdit || item.canDelete ? () => setActing({ tag: item, rename: false }) : undefined}
              onRecognize={() => recognize(item)}
            />
          )}
        />
      )}

      {acting && !acting.rename && (
        <BottomSheet title={acting.tag.name} onClose={() => setActing(null)}>
          {({ close }) => (
            <View style={styles.sheetBody}>
              <View style={[styles.sheetGroup, { backgroundColor: colors.surface2 }]}>
                {acting.tag.canEdit && (
                  <SheetRow icon={Pencil} label={t('编辑')} colors={colors} onPress={() => setActing({ tag: acting.tag, rename: true })} />
                )}
                {acting.tag.canDelete && (
                  <SheetRow
                    icon={Trash2}
                    label={t('删除')}
                    danger
                    colors={colors}
                    onPress={() => {
                      close();
                      remove(acting.tag);
                    }}
                  />
                )}
              </View>
            </View>
          )}
        </BottomSheet>
      )}
      {acting?.rename && (
        <RenameSheet
          name={acting.tag.name}
          colors={colors}
          onSubmit={(next) => userApi.tagUpdate(userid, acting.tag.id, next).then(apply)}
          onClose={() => setActing(null)}
        />
      )}
    </View>
  );
}

/** 标签行：名称、创建人，右侧认可（显示认可数，认可过高亮） */
function TagRow({ tag, first, last, busy, colors, onPress, onRecognize }: {
  tag: UserTag; first: boolean; last: boolean; busy: boolean; colors: Colors; onPress?: () => void; onRecognize: () => void;
}) {
  const tint = tag.recognized ? colors.primaryText : colors.text3;
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed: down }) => [
        styles.row,
        { backgroundColor: down ? colors.fillPressed : colors.surface },
        first && styles.rowFirst,
        last && styles.rowLast,
      ]}
    >
      <View style={[styles.rowMain, !first && { borderTopColor: colors.separator, borderTopWidth: StyleSheet.hairlineWidth }]}>
        <View style={styles.rowTexts}>
          <Text style={[typography.body, { color: colors.text }]} numberOfLines={1}>{tag.name}</Text>
          {!!tag.creator && <Text style={[typography.footnote, { color: colors.text3 }]} numberOfLines={1}>{t('由(*)创建', tag.creator)}</Text>}
        </View>
        <Pressable
          hitSlop={8}
          disabled={busy}
          onPress={onRecognize}
          accessibilityLabel={t('认可')}
          style={({ pressed: down }) => [
            styles.recognize,
            { backgroundColor: tag.recognized ? colors.primarySoft : colors.fill },
            (down || busy) && { opacity: pressed.iconOpacity },
          ]}
        >
          <Icon icon={ThumbsUp} color={tint} size={16} />
          <Text style={[typography.footnote, { color: tint }]}>{tag.recognitions > 0 ? tag.recognitions : t('认可')}</Text>
        </Pressable>
      </View>
    </Pressable>
  );
}

function SheetRow({ icon, label, danger, colors, onPress }: {
  icon: typeof Pencil; label: string; danger?: boolean; colors: Colors; onPress: () => void;
}) {
  const color = danger ? colors.danger : colors.text;
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.sheetRow, down && { backgroundColor: colors.fillPressed }]}>
      <Icon icon={icon} color={color} size={22} />
      <Text style={[typography.body, styles.sheetLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

function RenameSheet({ name, colors, onSubmit, onClose }: {
  name: string; colors: Colors; onSubmit: (name: string) => Promise<void>; onClose: () => void;
}) {
  const [value, setValue] = useState(name);
  const [saving, setSaving] = useState(false);
  const trimmed = value.trim();
  const canSave = !!trimmed && trimmed !== name && !saving;
  return (
    <BottomSheet
      title={t('编辑')}
      onClose={onClose}
      right={({ close }) => (
        <Pressable
          hitSlop={8}
          disabled={!canSave}
          onPress={() => {
            setSaving(true);
            onSubmit(trimmed).then(close).catch((error: unknown) => {
              failed(error);
              setSaving(false);
            });
          }}
        >
          {saving
            ? <ActivityIndicator color={colors.text3} />
            : <Text style={[typography.body, { color: canSave ? colors.primaryText : colors.text4 }]}>{t('完成')}</Text>}
        </Pressable>
      )}
    >
      <View style={styles.sheetBody}>
        <TextInput
          value={value}
          onChangeText={setValue}
          autoFocus
          selectTextOnFocus
          maxLength={NAME_MAX}
          placeholderTextColor={colors.text3}
          style={[inputTypography.body, styles.input, { backgroundColor: colors.fill, color: colors.text }]}
        />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  composer: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.page, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, borderRadius: radius.block, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: 40 },
  addButton: { minWidth: 64, height: 40, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  list: { paddingTop: spacing.md, paddingHorizontal: spacing.page },
  count: { marginHorizontal: spacing.lg, marginBottom: spacing.sm },
  row: { paddingLeft: spacing.lg },
  rowFirst: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card },
  rowLast: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 60, paddingRight: spacing.lg, paddingVertical: spacing.sm },
  rowTexts: { flex: 1, gap: 2 },
  recognize: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, height: 30, borderRadius: radius.pill },
  sheetBody: { paddingHorizontal: spacing.page, paddingBottom: spacing.md, gap: spacing.md },
  sheetGroup: { borderRadius: radius.card, overflow: 'hidden' },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.lg },
  sheetLabel: { flex: 1 },
});
