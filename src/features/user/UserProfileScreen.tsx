import { router, useFocusEffect } from 'expo-router';
import { Mail, MessageCircle, Phone, UsersRound, type LucideIcon } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { UserAvatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { ListRow, ListSection } from '../../ui/List';
import { PageHeader } from '../../ui/PageHeader';
import { pressed, radius, spacing, typography, useColors, type Colors } from '../../ui/tokens';
import { openMediaPreview } from '../media';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { userApi, type UserProfile } from './api';
import { CREATE_GROUP_TEXTS, CreateGroupSheet } from './CreateGroupSheet';

const TEXTS = [
  ...CREATE_GROUP_TEXTS,
  '个人信息', '职位/职称', '部门', '邮箱', '电话', '生日', '个性标签', '管理', '添加标签', '我的群组', '共同群组', '项目与任务', '(*)个',
  '开始聊天', '创建群组', '打电话', '发邮件', '机器人', '操作失败', '加载失败',
] as const;

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * 用户资料页（点群聊头像、@某人、成员操作「查看资料」、单聊资料卡进入）：资料、个性标签、共同群组，发起聊天或建群
 */
export function UserProfileScreen({ userid }: { userid: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [error, setError] = useState(false);
  const [creating, setCreating] = useState(false);
  // 大名字的下边缘（相对滚动内容）：滚过它之后导航栏显示名字
  const [heroTop, setHeroTop] = useState(0);
  const [nameBottom, setNameBottom] = useState(0);
  const [nameCovered, setNameCovered] = useState(false);

  // 从标签页回来时标签可能变了，每次回到本页都刷新
  useFocusEffect(useCallback(() => {
    let stale = false;
    userApi.profile(userid).then((data) => {
      if (stale) return;
      setProfile(data);
      setError(false);
    }).catch(() => !stale && setError(true));
    return () => {
      stale = true;
    };
  }, [userid]));

  if (!profile) {
    return (
      <View style={[styles.page, { backgroundColor: colors.bg }]}>
        {/* 与加载后的导航栏同为隐藏标题，否则资料到了以后名字会先显示再淡出 */}
        <PageHeader title="" titleHidden divider={false} colors={colors} onBack={() => router.back()} />
        {error
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
      </View>
    );
  }

  const actions: { icon: LucideIcon; label: string; run: () => void }[] = [];
  if (profile.chat) {
    actions.push(
      { icon: MessageCircle, label: t('开始聊天'), run: () => userApi.chat(userid).catch(failed) },
      { icon: UsersRound, label: t('创建群组'), run: () => setCreating(true) },
    );
  }
  // 机器人的邮箱是系统内部地址，不展示也不联系
  const email = profile.bot ? '' : profile.email;
  if (!profile.self && profile.tel) actions.push({ icon: Phone, label: t('打电话'), run: () => Linking.openURL(`tel:${profile.tel}`).catch(() => {}) });
  if (!profile.self && email) actions.push({ icon: Mail, label: t('发邮件'), run: () => Linking.openURL(`mailto:${email}`).catch(() => {}) });

  const infos = [
    { label: t('职位/职称'), value: profile.profession },
    { label: t('部门'), value: profile.department },
    { label: t('邮箱'), value: email, url: `mailto:${email}` },
    { label: t('电话'), value: profile.tel, url: `tel:${profile.tel}` },
    { label: t('生日'), value: profile.birthday },
  ].filter((item) => !!item.value);

  const openTags = () => router.push({ pathname: '/user-tags', params: { userid } });

  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      <PageHeader title={profile.nickname} titleHidden={!nameCovered} divider={false} colors={colors} onBack={() => router.back()} />
      <ScrollView
        scrollEventThrottle={16}
        onScroll={(event) => setNameCovered(nameBottom > 0 && event.nativeEvent.contentOffset.y >= heroTop + nameBottom)}
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + spacing.xxl }]}>
        <View style={styles.hero} onLayout={(event) => setHeroTop(event.nativeEvent.layout.y)}>
          <Pressable
            disabled={!profile.userimg}
            onPress={() => openMediaPreview({ kind: 'pictures', paths: [profile.userimg], position: 0, language: profile.language })}
            style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}
          >
            <UserAvatar userid={userid} uri={profile.userimg} name={profile.nickname} bot={profile.bot} size={80} />
          </Pressable>
          <Text
            style={[typography.title1, styles.center, { color: colors.text }]}
            numberOfLines={2}
            selectable
            onLayout={(event) => setNameBottom(event.nativeEvent.layout.y + event.nativeEvent.layout.height)}
          >
            {profile.nickname}
          </Text>
          <View style={styles.status}>
            {profile.bot
              ? <Text style={[typography.footnote, { color: colors.text3 }]}>{t('机器人')}</Text>
              : (
                <>
                  <View style={[styles.dot, { backgroundColor: profile.online.online ? colors.online : colors.text4 }]} />
                  <Text style={[typography.footnote, { color: colors.text3 }]}>{profile.online.text}</Text>
                </>
              )}
          </View>
          {!!profile.introduction && (
            <Text style={[typography.subhead, styles.center, { color: colors.text2 }]} selectable>{profile.introduction}</Text>
          )}
        </View>

        {actions.length > 0 && (
          <View style={styles.actions}>
            {actions.map(({ icon, label, run }) => (
              <Pressable
                key={label}
                onPress={run}
                style={({ pressed: down }) => [styles.action, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
              >
                <Icon icon={icon} color={colors.primaryText} size={22} />
                <Text style={[typography.caption, { color: colors.text }]} numberOfLines={1}>{label}</Text>
              </Pressable>
            ))}
          </View>
        )}

        <ListSection title={t('个人信息')} colors={colors}>
          {infos.map((item) => <InfoRow key={item.label} {...item} colors={colors} />)}
        </ListSection>

        <ListSection title={t('个性标签')} colors={colors}>
          {profile.tags.length > 0 && (
            <Pressable onPress={openTags} style={({ pressed: down }) => [styles.chips, down && { backgroundColor: colors.fillPressed }]}>
              {profile.tags.map((tag) => (
                <View key={tag.id} style={[styles.chip, { backgroundColor: tag.recognized ? colors.primarySoft : colors.fill }]}>
                  <Text style={[typography.subhead, { color: tag.recognized ? colors.primaryText : colors.text }]}>{tag.name}</Text>
                  {tag.recognitions > 0 && (
                    <Text style={[typography.caption, { color: tag.recognized ? colors.primaryText : colors.text3 }]}>{tag.recognitions}</Text>
                  )}
                </View>
              ))}
            </Pressable>
          )}
          <ListRow
            label={t(profile.tagTotal > 0 ? '管理' : '添加标签')}
            value={profile.tagTotal > 0 ? t('(*)个', profile.tagTotal) : undefined}
            chevron
            onPress={openTags}
            colors={colors}
          />
        </ListSection>

        <ListSection colors={colors}>
          <ListRow
            label={t(profile.self ? '我的群组' : '共同群组')}
            value={t('(*)个', profile.groups)}
            chevron
            onPress={() => router.push({ pathname: '/user-groups', params: { userid, self: profile.self ? 1 : 0 } })}
            colors={colors}
          />
          {profile.works && (
            <ListRow label={t('项目与任务')} chevron onPress={() => router.push({ pathname: '/user-works', params: { userid } })} colors={colors} />
          )}
        </ListSection>
      </ScrollView>
      {creating && (
        <CreateGroupSheet
          initial={profile.self ? [] : [{ userid, nickname: profile.nickname, userimg: profile.userimg, bot: !!profile.bot }]}
          colors={colors}
          onClose={() => setCreating(false)}
        />
      )}
    </View>
  );
}

/** 资料行：上为字段名，下为值；邮箱、电话点了交给系统 */
function InfoRow({ label, value, url, colors }: { label: string; value: string; url?: string; colors: Colors }) {
  return (
    <Pressable
      disabled={!url}
      onPress={() => url && Linking.openURL(url).catch(() => {})}
      style={({ pressed: down }) => [styles.infoRow, down && { backgroundColor: colors.fillPressed }]}
    >
      <Text style={[typography.footnote, { color: colors.text3 }]}>{label}</Text>
      <Text style={[typography.body, { color: url ? colors.link : colors.text }]} selectable={!url}>{value}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  body: { paddingTop: spacing.xl },
  hero: { alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.page * 2, paddingBottom: spacing.xl },
  center: { textAlign: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginHorizontal: spacing.page, marginBottom: spacing.xl },
  action: { flex: 1, alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.md, borderRadius: radius.card },
  infoRow: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, padding: spacing.lg },
  chip: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.pill },
});
