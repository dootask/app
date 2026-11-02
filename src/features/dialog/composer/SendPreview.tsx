import { Image } from 'expo-image';
import { Play, Send, Trash2, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import {
  FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { radius, spacing, typography } from '../../../ui/tokens';
import type { LocalFile } from '../upload';
import { OriginalToggle } from './PhotoStrip';

export const SEND_PREVIEW_TEXTS = ['添加说明...', '发送', '删除', '关闭'] as const;

const TEXT = '#FFFFFF';
const MUTED = 'rgba(255,255,255,0.6)';
const FIELD = 'rgba(255,255,255,0.14)';

/**
 * 选图后的发送预览：全屏深底（看图不受主题影响），左右翻看，可删除、勾原图、加说明
 * 删到一张不剩等于取消
 */
export function SendPreview({ files, original: initialOriginal, onSend, onClose }: {
  files: LocalFile[];
  original: boolean;
  onSend: (files: LocalFile[], original: boolean, caption: string) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [items, setItems] = useState(files);
  const [index, setIndex] = useState(0);
  const [original, setOriginal] = useState(initialOriginal);
  const [caption, setCaption] = useState('');
  const pager = useRef<FlatList<LocalFile>>(null);

  const show = (next: number) => {
    setIndex(next);
    pager.current?.scrollToIndex({ index: next, animated: false });
  };
  const remove = () => {
    if (items.length === 1) {
      onClose();
      return;
    }
    const next = Math.min(index, items.length - 2);
    setItems(items.filter((_, i) => i !== index));
    setIndex(next);
  };
  const hasImage = items.some((item) => item.media?.kind === 'image');

  return (
    <Modal visible animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.bar}>
          <Pressable hitSlop={8} onPress={onClose} accessibilityLabel={t('关闭')} style={styles.barButton}>
            <Icon icon={X} color={TEXT} size={24} />
          </Pressable>
          <Text style={[typography.body, styles.count]}>{items.length > 1 ? `${index + 1} / ${items.length}` : ''}</Text>
          <Pressable hitSlop={8} onPress={remove} accessibilityLabel={t('删除')} style={styles.barButton}>
            <Icon icon={Trash2} color={TEXT} size={22} />
          </Pressable>
        </View>

        <FlatList
          ref={pager}
          style={styles.pager}
          horizontal
          pagingEnabled
          data={items}
          keyExtractor={(item) => item.uri}
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          onMomentumScrollEnd={(event) => setIndex(Math.round(event.nativeEvent.contentOffset.x / width))}
          renderItem={({ item }) => (
            <View style={[styles.page2, { width }]}>
              <Image source={item.uri} style={styles.image} contentFit="contain" recyclingKey={item.uri} />
              {item.media?.kind === 'video' && (
                <View style={styles.play}>
                  <Icon icon={Play} color={TEXT} size={28} />
                </View>
              )}
            </View>
          )}
        />

        {items.length > 1 && (
          <FlatList
            horizontal
            style={styles.thumbs}
            data={items}
            extraData={index}
            keyExtractor={(item) => item.uri}
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.thumbList}
            renderItem={({ item, index: i }) => (
              <Pressable onPress={() => show(i)}>
                <Image source={item.uri} style={[styles.thumb, i === index && styles.thumbOn]} contentFit="cover" recyclingKey={item.uri} />
              </Pressable>
            )}
          />
        )}

        <View style={styles.footer}>
          {hasImage && <OriginalToggle on={original} color={TEXT} border={MUTED} onChange={setOriginal} />}
          <TextInput
            value={caption}
            onChangeText={setCaption}
            placeholder={t('添加说明...')}
            placeholderTextColor={MUTED}
            multiline
            style={[typography.body, styles.input]}
          />
          <Pressable onPress={() => onSend(items, original, caption.trim())} accessibilityLabel={t('发送')} style={styles.send}>
            <Icon icon={Send} color={TEXT} size={20} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000000' },
  bar: { flexDirection: 'row', alignItems: 'center', height: 48, paddingHorizontal: spacing.sm },
  barButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  count: { flex: 1, textAlign: 'center', color: TEXT },
  pager: { flex: 1 },
  page2: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  image: { width: '100%', height: '100%' },
  play: { position: 'absolute', width: 60, height: 60, borderRadius: 30, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  thumbs: { flexGrow: 0 },
  thumbList: { gap: spacing.xs, paddingHorizontal: spacing.page, paddingVertical: spacing.sm },
  thumb: { width: 52, height: 52, borderRadius: radius.bubbleTight, opacity: 0.6 },
  thumbOn: { opacity: 1, borderWidth: 2, borderColor: '#84C56A' },
  footer: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.page, paddingVertical: spacing.sm },
  input: { flex: 1, maxHeight: 100, minHeight: 40, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.block, backgroundColor: FIELD, color: TEXT },
  send: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#84C56A', alignItems: 'center', justifyContent: 'center' },
});
