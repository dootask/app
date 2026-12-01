import { Image } from 'expo-image';
import { Check, Images } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { useChat } from '../../../../packages/chat-ui/src';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../../ui/tokens';
import type { LocalFile } from '../upload';
import { loadRecentPhotos, photoAccess, type PhotoAccess } from './recentPhotos';

export const PHOTO_STRIP_TEXTS = ['原图', '预览', '发送', '允许访问相册，快速发送最近的照片'] as const;

const THUMB = 96;
/** 照片一排的高度（不含选中后出现的操作条），加号面板按它定高 */
export const PHOTO_STRIP_HEIGHT = spacing.md + THUMB;
const SELECT_LIMIT = 9;
/** 读到照片前先占位的格数（铺满一屏宽即可） */
const PLACEHOLDERS = 6;

/** 勾选框：圆形，选中时显示 */
export function OriginalToggle({ on, color, border, onChange }: { on: boolean; color: string; border: string; onChange: (on: boolean) => void }) {
  return (
    <Pressable hitSlop={8} onPress={() => onChange(!on)} style={strip.original} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
      <View style={[strip.radio, on ? { backgroundColor: '#84C56A', borderColor: '#84C56A' } : { borderColor: border }]}>
        {on && <Icon icon={Check} color="#FFFFFF" size={12} />}
      </View>
      <Text style={[typography.subhead, { color }]}>{t('原图')}</Text>
    </Pressable>
  );
}

/**
 * 加号面板顶部的最近照片：点选（带序号，最多 9 张），选了之后出现原图、预览、发送
 * 面板常驻缓存不卸载，收起或操作后清空选择；每次打开面板时刷新最近照片
 */
export function PhotoStrip({ colors, onPreview, onSend }: {
  colors: Colors;
  onPreview: (files: LocalFile[], original: boolean) => void;
  onSend: (files: LocalFile[], original: boolean) => void;
}) {
  const { activePanel } = useChat();
  const open = activePanel === 'more';
  const [access, setAccess] = useState<PhotoAccess | null>(null);
  const [photos, setPhotos] = useState<LocalFile[] | null>(null);
  const [selected, setSelected] = useState<LocalFile[]>([]);
  const [original, setOriginal] = useState(false);

  useEffect(() => {
    let stale = false;
    photoAccess().then((next) => !stale && setAccess(next)).catch(() => {});
    return () => {
      stale = true;
    };
  }, []);

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      setSelected([]);
      setOriginal(false);
    }
  }

  useEffect(() => {
    if (access !== 'granted') return;
    if (!open && photos !== null) return;
    let stale = false;
    loadRecentPhotos().then((list) => !stale && setPhotos(list)).catch(() => {});
    return () => {
      stale = true;
    };
    // 面板重新打开时刷新列表（不依赖 photos 避免死循环）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [access, open]);

  if (access === 'ask') {
    return (
      <Pressable
        onPress={() => photoAccess(true).then(setAccess).catch(() => {})}
        style={({ pressed: down }) => [strip.ask, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
      >
        <Icon icon={Images} color={colors.text2} size={20} />
        <Text style={[typography.subhead, strip.askText, { color: colors.text2 }]}>{t('允许访问相册，快速发送最近的照片')}</Text>
      </Pressable>
    );
  }
  // 权限或照片还没读到时先用灰块占住位置，读到后面板不跳动
  if (access === null || (access === 'granted' && photos === null)) {
    return (
      <View style={[strip.list, strip.placeholders]}>
        {Array.from({ length: PLACEHOLDERS }, (_, index) => <View key={index} style={[strip.thumb, { backgroundColor: colors.fill }]} />)}
      </View>
    );
  }
  if (!photos?.length) return null;

  const toggle = (photo: LocalFile) => {
    setSelected((list) => {
      if (list.some((item) => item.uri === photo.uri)) return list.filter((item) => item.uri !== photo.uri);
      return list.length < SELECT_LIMIT ? [...list, photo] : list;
    });
  };

  return (
    <View>
      <FlatList
        horizontal
        data={photos}
        extraData={selected}
        keyExtractor={(photo) => photo.uri}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={strip.list}
        renderItem={({ item }) => {
          const order = selected.findIndex((photo) => photo.uri === item.uri) + 1;
          return (
            <Pressable onPress={() => toggle(item)} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
              <Image source={item.uri} style={[strip.thumb, { backgroundColor: colors.fill }]} contentFit="cover" transition={120} recyclingKey={item.uri} />
              <View style={[strip.badge, order > 0 ? strip.badgeOn : strip.badgeOff]}>
                {order > 0 && <Text style={strip.badgeText}>{order}</Text>}
              </View>
            </Pressable>
          );
        }}
      />
      {selected.length > 0 && (
        <View style={strip.bar}>
          <OriginalToggle on={original} color={colors.text} border={colors.text3} onChange={setOriginal} />
          <View style={strip.spacer} />
          <Pressable
            hitSlop={8}
            onPress={() => {
              const picked = selected;
              const orig = original;
              setSelected([]);
              setOriginal(false);
              onPreview(picked, orig);
            }}
            style={strip.button}
          >
            <Text style={[typography.subhead, { color: colors.text }]}>{t('预览')}</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              const picked = selected;
              const orig = original;
              setSelected([]);
              setOriginal(false);
              onSend(picked, orig);
            }}
            style={({ pressed: down }) => [strip.button, strip.send, { backgroundColor: colors.primary }, down && { opacity: pressed.iconOpacity }]}
          >
            <Text style={[typography.subhead, strip.sendText]}>{`${t('发送')} ${selected.length}`}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const strip = StyleSheet.create({
  list: { gap: spacing.xs, paddingHorizontal: spacing.page, paddingTop: spacing.md },
  placeholders: { flexDirection: 'row', overflow: 'hidden' },
  thumb: { width: THUMB, height: THUMB, borderRadius: radius.bubbleTight },
  badge: { position: 'absolute', top: spacing.xs, right: spacing.xs, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  badgeOn: { backgroundColor: '#84C56A' },
  badgeOff: { borderWidth: 1.5, borderColor: '#FFFFFF', backgroundColor: 'rgba(0,0,0,0.25)' },
  badgeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.page, paddingTop: spacing.sm },
  spacer: { flex: 1 },
  original: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  button: { height: 32, justifyContent: 'center', paddingHorizontal: spacing.sm },
  send: { borderRadius: radius.pill, paddingHorizontal: spacing.md },
  sendText: { color: '#FFFFFF', fontWeight: '600' },
  ask: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginHorizontal: spacing.page, marginTop: spacing.md, padding: spacing.md, borderRadius: radius.block },
  askText: { flex: 1 },
});
