import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showActionSheet } from '../../ui/ActionSheet';
import { UserAvatar } from '../../ui/Avatar';
import { t, useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { spacing, typography, useColors } from '../../ui/tokens';
import { openMediaPreview } from '../media';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { shellRequest } from '../shared-webview/shellRpc';
import { MSG_FILE_TEXTS, msgFileMenu, openMsgFile } from './info/msgFile';
import { galleryOf } from './message/gallery';
import { BODY_TEXTS, isStickerBody, MessageBody, StickerBody } from './message/MessageBody';
import { bubbleTones } from './message/MessageRow';
import { openLocation } from './message/openLocation';
import type { RichHandlers } from './message/RichText';
import type { AiBody, MsgBody, WebMsg, WebUser } from './message/types';
import { useRunPress } from './message/useRunPress';
import { toggleVoice } from './message/voice';
import { formatDay, formatTime } from './parts';

const TEXTS = [...BODY_TEXTS, ...MSG_FILE_TEXTS, '加载失败'] as const;

interface MergedMsg {
  id: number;
  userid: number;
  createdAt: number;
  body: Exclude<MsgBody, AiBody>;
}

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * 合并转发详情：只读的聊天记录，图片、视频、文件、语音、位置和嵌套的合并转发可以继续点开
 */
export function MergeDetailScreen({ id, title }: { id: number; title: string }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [msgs, setMsgs] = useState<MergedMsg[] | null>(null);
  const [users, setUsers] = useState<Record<number, WebUser>>({});
  const [language, setLanguage] = useState('');
  const [error, setError] = useState(false);

  useEffect(() => {
    shellRequest<{ msgs: MergedMsg[]; users: WebUser[]; language: string }>('msg.mergeDetail', { id }).then((data) => {
      setMsgs(data.msgs);
      setUsers(Object.fromEntries(data.users.map((user) => [user.userid, user])));
      setLanguage(data.language);
    }).catch(() => setError(true));
  }, [id]);

  const tone = useMemo(() => bubbleTones(colors).peer, [colors]);

  const openGallery = (url: string) => {
    const paths = galleryOf([...(msgs ?? [])].reverse() as unknown as WebMsg[]);
    openMediaPreview({ kind: 'pictures', paths, position: Math.max(0, paths.indexOf(url)), language });
  };
  const onPressRun = useRunPress();
  const handlers: RichHandlers = {
    onPressRun,
    onPressImage: (block) => {
      if (block.url) openGallery(block.url);
    },
  };
  const open = (msg: MergedMsg) => {
    const { body } = msg;
    switch (body.kind) {
      case 'rich': if (body.long) router.push({ pathname: '/dialog-long', params: { id: msg.id } }); break;
      case 'image': openGallery(body.url); break;
      case 'video': openMediaPreview({ kind: 'video', path: body.url, language }); break;
      case 'file': openMsgFile({ id: msg.id, name: body.name, size: body.size }); break;
      case 'record': toggleVoice(body.url); break;
      case 'location': openLocation(body).catch(failed); break;
      case 'mergeForward': router.push({ pathname: '/dialog-merge', params: { id: msg.id, title: body.title } }); break;
    }
  };

  /** 长按文件：在线预览、分享 */
  const fileMenu = (msg: MergedMsg) => {
    if (msg.body.kind !== 'file') return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    showActionSheet({ groups: [msgFileMenu({ id: msg.id, name: msg.body.name, size: msg.body.size })] });
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader title={title} colors={colors} onBack={() => router.back()} />
      {!msgs ? (
        error
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />
      ) : (
        <FlatList
          data={msgs}
          keyExtractor={(msg) => String(msg.id)}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xxl }]}
          renderItem={({ item, index }) => {
            const user = users[item.userid];
            const newDay = index === 0 || formatDay(msgs[index - 1].createdAt) !== formatDay(item.createdAt);
            return (
              <>
                {newDay && <Text style={[typography.caption, styles.day, { color: colors.text3 }]}>{formatDay(item.createdAt)}</Text>}
                <View style={styles.row}>
                  <UserAvatar uri={user?.userimg} name={user?.nickname ?? ''} size={32} />
                  <View style={styles.main}>
                    <View style={styles.head}>
                      <Text style={[typography.caption, styles.name, { color: colors.text3 }]} numberOfLines={1}>{user?.nickname ?? ''}</Text>
                      <Text style={[typography.caption, { color: colors.text3 }]}>{formatTime(item.createdAt)}</Text>
                    </View>
                    <Bubble
                      color={colors.surface}
                      onPress={() => open(item)}
                      onLongPress={item.body.kind === 'file' ? () => fileMenu(item) : undefined}
                    >
                      {isStickerBody(item.body)
                        ? <StickerBody body={item.body} />
                        : <MessageBody body={item.body} msgId={item.id} tone={tone} users={users} handlers={handlers} />}
                    </Bubble>
                  </View>
                </View>
              </>
            );
          }}
        />
      )}
    </View>
  );
}

function Bubble({ color, onPress, onLongPress, children }: {
  color: string; onPress: () => void; onLongPress?: () => void; children: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={[styles.bubble, { backgroundColor: color }]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  list: { padding: spacing.page, gap: spacing.lg },
  day: { textAlign: 'center' },
  row: { flexDirection: 'row', gap: spacing.sm },
  main: { flex: 1, gap: spacing.xs },
  head: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  name: { flexShrink: 1 },
  bubble: { alignSelf: 'flex-start', maxWidth: '100%', padding: spacing.md, borderRadius: spacing.md },
});
