import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Check, Plus, X } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../../ui/Icon';
import { t, useTranslations } from '../../../ui/i18n';
import { ListRow, ListSection } from '../../../ui/List';
import { PageHeader } from '../../../ui/PageHeader';
import { radius, spacing, typography, useColors } from '../../../ui/tokens';
import { useCoverTopLayer } from '../../shared-webview/useCoverTopLayer';
import { dialogInfoApi as api } from './api';
import { encodeImage, pickImages } from './pickAvatar';

/** 举报类型（值与接口、后台管理一致） */
const TYPES = [
  { id: 10, label: '诈骗诱导转账' },
  { id: 20, label: '引流下载其他APP付费' },
  { id: 30, label: '敲诈勒索' },
  { id: 40, label: '照片与本人不一致' },
  { id: 50, label: '色情低俗' },
  { id: 60, label: '频繁广告骚扰' },
  { id: 70, label: '其他问题' },
];
const TEXTS = [
  '匿名举报', '提交', '请选择举报类型', '请输入举报原因', '请输入填写详细的举报原因，以使我们更好的帮助你解决问题', '图片', '举报成功', '操作失败', ...TYPES.map((item) => item.label),
] as const;

const REASON_MAX = 500;
const IMAGE_MAX = 5;
/** 上传前缩到的最大宽度（与网页一致） */
const IMAGE_WIDTH = 2048;
const THUMB = 76;

/**
 * 举报投诉（会话信息页进入）：选类型、写原因，可附最多 5 张图
 */
export function DialogReportScreen({ dialogId }: { dialogId: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [type, setType] = useState(0);
  const [reason, setReason] = useState('');
  const [images, setImages] = useState<{ uri: string; width: number }[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const text = reason.trim();
  const canSubmit = !!type && !!text && !submitting;

  const addImages = () => {
    pickImages(IMAGE_MAX - images.length).then((picked) => setImages((old) => [...old, ...picked].slice(0, IMAGE_MAX))).catch(() => {});
  };
  const submit = async () => {
    setSubmitting(true);
    try {
      const paths: string[] = [];
      for (const { uri, width } of images) {
        const image64 = await encodeImage(uri, width > IMAGE_WIDTH ? { width: IMAGE_WIDTH } : undefined);
        paths.push((await api.reportImage(image64)).path);
      }
      await api.report(dialogId, type, text, paths);
      showToast({ message: t('举报成功'), type: 'success' });
      router.back();
    } catch (error) {
      showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
      setSubmitting(false);
    }
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader
        title={t('匿名举报')}
        colors={colors}
        onBack={() => router.back()}
        right={(
          <Pressable hitSlop={8} disabled={!canSubmit} onPress={submit} style={styles.headerAction}>
            {submitting
              ? <ActivityIndicator color={colors.text3} />
              : <Text style={[typography.body, { color: canSubmit ? colors.primaryText : colors.text4 }]}>{t('提交')}</Text>}
          </Pressable>
        )}
      />
      <KeyboardAwareScrollView
        bottomOffset={spacing.xl}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + spacing.xxl }]}
      >
        <ListSection title={t('请选择举报类型')} colors={colors}>
          {TYPES.map((item) => (
            <ListRow
              key={item.id}
              label={t(item.label)}
              trailing={item.id === type && <Icon icon={Check} color={colors.primary} size={20} />}
              onPress={() => setType(item.id)}
              colors={colors}
            />
          ))}
        </ListSection>

        <ListSection title={t('请输入举报原因')} colors={colors}>
          <TextInput
            value={reason}
            onChangeText={setReason}
            multiline
            maxLength={REASON_MAX}
            textAlignVertical="top"
            placeholder={t('请输入填写详细的举报原因，以使我们更好的帮助你解决问题')}
            placeholderTextColor={colors.text3}
            style={[typography.body, styles.reason, { color: colors.text }]}
          />
        </ListSection>

        <View style={styles.images}>
          {images.map((image) => (
            <View key={image.uri}>
              <Image source={image.uri} contentFit="cover" style={styles.thumb} />
              <Pressable
                hitSlop={8}
                onPress={() => setImages((old) => old.filter((item) => item.uri !== image.uri))}
                style={[styles.remove, { backgroundColor: colors.mediaScrim }]}
              >
                <Icon icon={X} color="#FFFFFF" size={14} />
              </Pressable>
            </View>
          ))}
          {images.length < IMAGE_MAX && (
            <Pressable
              onPress={addImages}
              accessibilityLabel={t('图片')}
              style={({ pressed: down }) => [styles.thumb, styles.add, { backgroundColor: down ? colors.fillPressed : colors.surface }]}
            >
              <Icon icon={Plus} color={colors.text3} size={26} />
            </Pressable>
          )}
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  headerAction: { paddingHorizontal: spacing.md },
  body: { paddingTop: spacing.lg, gap: spacing.xl },
  reason: { minHeight: 120, padding: spacing.lg },
  images: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginHorizontal: spacing.page },
  thumb: { width: THUMB, height: THUMB, borderRadius: radius.block },
  add: { alignItems: 'center', justifyContent: 'center' },
  remove: { position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
});
