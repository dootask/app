import { router, useFocusEffect } from 'expo-router';
import { Mail, MessageCircle, Phone, UsersRound, type LucideIcon } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { UserAvatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { ListRow, ListSection } from '../../ui/List';
import { PageHeader } from '../../ui/PageHeader';
import { pressed, radius, spacing, typography, useColors, type Colors } from '../../ui/tokens';
import { openMediaPreview } from '../media';
import type { WebUser } from '../dialog/message/types';
import { takeNativePreload } from '../shared-webview/coordinator';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { userApi, type UserProfile, type UserProfileMore } from './api';
import { CREATE_GROUP_TEXTS, CreateGroupSheet } from './CreateGroupSheet';

const TEXTS = [
  ...CREATE_GROUP_TEXTS,
  '个人信息', '职位/职称', '部门', '邮箱', '电话', '生日', '个性标签', '管理', '添加标签', '我的群组', '共同群组', '项目与任务', '(*)个',
  '开始聊天', '创建群组', '打电话', '发邮件', '机器人', 'AI 员工', '操作失败', '加载失败',
] as const;

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
}

/**
 * 用户资料页（点群聊头像、@某人、成员操作「查看资料」、单聊资料卡进入）：资料、个性标签、共同群组，发起聊天或建群
 * 打开时带来的头像、名字先显示；基本资料（网页缓存）与另外请求的部分各自到了再换上，没到的位置先占位
 */
export function UserProfileScreen({ userid }: { userid: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [seed] = useState(() => takeNativePreload<WebUser>('userProfile', 'userid', userid));
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [more, setMore] = useState<UserProfileMore | null>(null);
  const [error, setError] = useState(false);
  const [creating, setCreating] = useState(false);
  // 大名字的下边缘（相对滚动内容）：滚过它之后导航栏显示名字
  const [heroTop, setHeroTop] = useState(0);
  const [nameBottom, setNameBottom] = useState(0);
  const [nameCovered, setNameCovered] = useState(false);

  // 从标签页回来时标签可能变了，每次回到本页都刷新（刷新时旧内容留着）
  useFocusEffect(useCallback(() => {
    let stale = false;
    userApi.profile(userid).then((data) => {
      if (stale) return;
      setProfile(data);
      setError(false);
    }).catch(() => !stale && setError(true));
    userApi.profileMore(userid).then((data) => !stale && setMore(data)).catch(() => {});
    return () => {
      stale = true;
    };
  }, [userid]));

  const head = profile ?? seed;
  const actions: { icon: LucideIcon; label: string; run: () => void }[] = [];
  if (profile?.chat) {
    actions.push(
      { icon: MessageCircle, label: t('开始聊天'), run: () => userApi.chat(userid).catch(failed) },
      { icon: UsersRound, label: t('创建群组'), run: () => setCreating(true) },
    );
  }
  // 机器人的邮箱是系统内部地址，不展示也不联系
  const email = !profile || profile.bot ? '' : profile.email;
  if (profile && !profile.self && profile.tel) actions.push({ icon: Phone, label: t('打电话'), run: () => Linking.openURL(`tel:${profile.tel}`).catch(() => {}) });
  if (profile && !profile.self && email) actions.push({ icon: Mail, label: t('发邮件'), run: () => Linking.openURL(`mailto:${email}`).catch(() => {}) });

  const infos = profile ? [
    { label: t('职位/职称'), value: profile.profession },
    { label: t('部门'), value: profile.department },
    { label: t('邮箱'), value: email, url: `mailto:${email}` },
    { label: t('电话'), value: profile.tel, url: `tel:${profile.tel}` },
    { label: t('生日'), value: more?.birthday ?? '' },
  ].filter((item) => !!item.value) : [];

  const openTags = () => router.push({ pathname: '/user-tags', params: { userid } });

  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      {/* 名字没到时也是隐藏标题，否则名字会先显示再淡出 */}
      <PageHeader title={head?.nickname ?? ''} titleHidden={!nameCovered} divider={false} colors={colors} onBack={() => router.back()} />
      <ScrollView
        scrollEventThrottle={16}
        onScroll={(event) => setNameCovered(nameBottom > 0 && event.nativeEvent.contentOffset.y >= heroTop + nameBottom)}
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + spacing.xxl }]}>
        <View style={styles.hero} onLayout={(event) => setHeroTop(event.nativeEvent.layout.y)}>
          {head ? (
            <Pressable
              disabled={!profile?.userimg}
              onPress={() => profile && openMediaPreview({ kind: 'pictures', paths: [profile.userimg], position: 0, language: profile.language })}
              style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}
            >
              <UserAvatar uri={head.userimg} name={head.nickname} size={80} />
            </Pressable>
          ) : <View style={[styles.avatarBlank, { backgroundColor: colors.fill }]} />}
          {head ? (
            <Text
              style={[typography.title1, styles.center, { color: colors.text }]}
              numberOfLines={2}
              selectable
              onLayout={(event) => setNameBottom(event.nativeEvent.layout.y + event.nativeEvent.layout.height)}
            >
              {head.nickname}
            </Text>
          ) : <Blank width={120} lineHeight={typography.title1.lineHeight} colors={colors} />}
          <View style={styles.status}>
            {head?.bot
              // 带来的头像名字里分不出 AI 员工，资料到了再显示，免得「机器人」闪成「AI 员工」
              ? profile && <Text style={[typography.footnote, { color: colors.text3 }]}>{profile.ai ? t('AI 员工') : t('机器人')}</Text>
              : profile ? (
                <>
                  <View style={[styles.dot, { backgroundColor: profile.online.online ? colors.online : colors.text4 }]} />
                  <Text style={[typography.footnote, { color: colors.text3 }]}>{profile.online.text}</Text>
                </>
              ) : <Blank width={64} lineHeight={typography.footnote.lineHeight} colors={colors} />}
          </View>
          {!!more?.introduction && (
            <Text style={[typography.subhead, styles.center, { color: colors.text2 }]} selectable>{more.introduction}</Text>
          )}
        </View>

        {error && !profile && <Text style={[typography.subhead, styles.center, { color: colors.text3 }]}>{t('加载失败')}</Text>}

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

        {!error && !profile && <BlankSections colors={colors} />}

        {profile && (
          <ListSection title={t('个人信息')} colors={colors}>
            {infos.map((item) => <InfoRow key={item.label} {...item} colors={colors} />)}
          </ListSection>
        )}

        {profile && (
          <ListSection title={t('个性标签')} colors={colors}>
            {!more && (
              <View style={styles.chips}>
                {CHIP_BLANKS.map((width) => <View key={width} style={[styles.chipBlank, { width, backgroundColor: colors.fill }]} />)}
              </View>
            )}
            {!!more?.tags.length && (
              <Pressable onPress={openTags} style={({ pressed: down }) => [styles.chips, down && { backgroundColor: colors.fillPressed }]}>
                {more.tags.map((tag) => (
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
              label={t(more?.tagTotal === 0 ? '添加标签' : '管理')}
              value={more?.tagTotal ? t('(*)个', more.tagTotal) : undefined}
              chevron
              onPress={openTags}
              colors={colors}
            />
          </ListSection>
        )}

        {profile && (
          <ListSection colors={colors}>
            <ListRow
              label={t(profile.self ? '我的群组' : '共同群组')}
              value={more ? t('(*)个', more.groups) : undefined}
              chevron
              onPress={() => router.push({ pathname: '/user-groups', params: { userid, self: profile.self ? 1 : 0 } })}
              colors={colors}
            />
            {more?.works && (
              <ListRow label={t('项目与任务')} chevron onPress={() => router.push({ pathname: '/user-works', params: { userid } })} colors={colors} />
            )}
          </ListSection>
        )}
      </ScrollView>
      {creating && profile && (
        <CreateGroupSheet
          initial={profile.self ? [] : [{ userid, nickname: profile.nickname, userimg: profile.userimg, bot: !!profile.bot }]}
          colors={colors}
          onClose={() => setCreating(false)}
        />
      )}
    </View>
  );
}

/** 标签没到前的占位宽度 */
const CHIP_BLANKS = [56, 72, 48];

/** 文字没到前的占位条，与该行文字同高 */
function Blank({ width, lineHeight, colors }: { width: number; lineHeight?: number; colors: Colors }) {
  return (
    <View style={[styles.blankLine, { height: lineHeight }]}>
      <View style={[styles.blankBar, { width, backgroundColor: colors.fill }]} />
    </View>
  );
}

/** 基本资料没到前的分组占位：个人信息几行 */
function BlankSections({ colors }: { colors: Colors }) {
  return (
    <ListSection colors={colors}>
      {[72, 96, 140].map((width) => (
        <View key={width} style={styles.infoRow}>
          <Blank width={48} lineHeight={typography.footnote.lineHeight} colors={colors} />
          <Blank width={width} lineHeight={typography.body.lineHeight} colors={colors} />
        </View>
      ))}
    </ListSection>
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
  body: { paddingTop: spacing.xl },
  hero: { alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.page * 2, paddingBottom: spacing.xl },
  center: { textAlign: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
  avatarBlank: { width: 80, height: 80, borderRadius: 40 },
  blankLine: { justifyContent: 'center' },
  blankBar: { height: 10, borderRadius: 5 },
  chipBlank: { height: 28, borderRadius: radius.pill },
  actions: { flexDirection: 'row', gap: spacing.sm, marginHorizontal: spacing.page, marginBottom: spacing.xl },
  action: { flex: 1, alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.md, borderRadius: radius.card },
  infoRow: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, padding: spacing.lg },
  chip: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.pill },
});
