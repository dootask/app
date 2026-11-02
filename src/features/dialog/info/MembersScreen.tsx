import { router, useFocusEffect } from 'expo-router';
import { Check, MessageCircle, ShieldCheck, ShieldOff, UserMinus, UserPlus, UserRound } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { Avatar, userAvatarColor } from '../../../ui/Avatar';
import { BottomSheet } from '../../../ui/BottomSheet';
import { Icon } from '../../../ui/Icon';
import { t, useTranslations } from '../../../ui/i18n';
import { PageHeader } from '../../../ui/PageHeader';
import { avatarColors, pressed, radius, size, spacing, typography, useColors, type Colors } from '../../../ui/tokens';
import { useCoverTopLayer } from '../../shared-webview/useCoverTopLayer';
import { dialogInfoApi as api, type Candidate, type DialogInfo, type Member } from './api';

const TEXTS = [
  '群成员 ((*)人)', '转让群主', '转让群主身份', '确定转让', '添加成员', '搜索', '群主', '群管理员', '机器人', '暂无', '加载失败', '操作失败', '取消', '添加',
  '查看资料', '发送消息', '任命群管理员', '罢免群管理员', '移出群组', '你确定要将【(*)】移出群组吗？', '最多选择(*)人', '已在群中',
] as const;

/** 一次最多邀请的人数（与网页一致） */
const MAX_ADD = 100;
const SEARCH_DELAY = 300;

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败') });
}

function memberColor({ userid, bot }: { userid: number; bot: boolean }): string {
  return bot ? avatarColors.bot : userAvatarColor(userid);
}

/**
 * 群成员页：mode 为空时浏览与管理（点成员弹出操作），transfer 为选新群主，add 为邀请成员
 */
export function MembersScreen({ dialogId, mode }: { dialogId: number; mode?: 'transfer' | 'add' }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const [info, setInfo] = useState<DialogInfo | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    let stale = false;
    Promise.all([api.info(dialogId), api.members(dialogId)]).then(([data, list]) => {
      if (stale) return;
      setInfo(data);
      setMembers(list);
      setError(false);
    }).catch(() => !stale && setError(true));
    return () => {
      stale = true;
    };
  }, [dialogId]);
  // 从这里点开的单聊回来时，成员可能已有变化
  useFocusEffect(load);

  if (mode === 'add') {
    return <AddMembers dialogId={dialogId} members={members} colors={colors} />;
  }
  return (
    <MemberList
      dialogId={dialogId}
      transfer={mode === 'transfer'}
      info={info}
      members={members}
      error={error}
      colors={colors}
      onChanged={(next) => {
        if (next) setInfo(next);
        load();
      }}
    />
  );
}

function MemberList({ dialogId, transfer, info, members, error, colors, onChanged }: {
  dialogId: number; transfer: boolean; info: DialogInfo | null; members: Member[] | null; error: boolean; colors: Colors;
  onChanged: (info?: DialogInfo) => void;
}) {
  const insets = useSafeAreaInsets();
  const [key, setKey] = useState('');
  const [acting, setActing] = useState<Member | null>(null);
  const word = key.trim().toLowerCase();
  const list = useMemo(() => {
    const all = transfer ? (members ?? []).filter((m) => m.role !== 'owner' && !m.bot) : members ?? [];
    return word ? all.filter((m) => m.key.includes(word)) : all;
  }, [members, transfer, word]);

  const pick = (member: Member) => {
    if (!transfer) {
      setActing(member);
      return;
    }
    Alert.alert(t('转让群主身份'), member.nickname, [
      { text: t('取消'), style: 'cancel' },
      { text: t('确定转让'), onPress: () => api.transfer(dialogId, member.userid).then(() => router.back()).catch(failed) },
    ]);
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      <PageHeader
        title={transfer ? t('转让群主') : t('群成员 ((*)人)', members?.length ?? info?.people ?? 0)}
        right={!transfer && info?.can.addMember ? (
          <Pressable
            hitSlop={8}
            accessibilityLabel={t('添加成员')}
            onPress={() => router.push({ pathname: '/dialog-members', params: { dialogId, mode: 'add' } })}
            style={({ pressed: down }) => [styles.barButton, down && { opacity: pressed.iconOpacity }]}
          >
            <Icon icon={UserPlus} color={colors.text} size={22} />
          </Pressable>
        ) : undefined}
        colors={colors}
        onBack={() => router.back()}
      />
      <TextInput
        value={key}
        onChangeText={setKey}
        placeholder={t('搜索')}
        placeholderTextColor={colors.text3}
        style={[typography.body, styles.search, { backgroundColor: colors.fill, color: colors.text }]}
      />
      {!members && (error
        ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
        : <ActivityIndicator style={styles.placeholder} color={colors.text3} />)}
      {!!members && (
        <FlatList
          data={list}
          keyExtractor={(item) => String(item.userid)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing.md }}
          ListEmptyComponent={<Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('暂无')}</Text>}
          renderItem={({ item }) => (
            <Pressable onPress={() => pick(item)} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
              <View>
                <Avatar key={item.userimg} uri={item.userimg} name={item.nickname} color={memberColor(item)} size={40} />
                {item.online && <View style={[styles.onlineDot, { backgroundColor: colors.online, borderColor: colors.surface }]} />}
              </View>
              <Text style={[typography.body, styles.name, { color: colors.text }]} numberOfLines={1}>{item.nickname}</Text>
              {!!item.role && <Tag text={t(item.role === 'owner' ? '群主' : '群管理员')} strong colors={colors} />}
              {item.bot && <Tag text={t('机器人')} colors={colors} />}
            </Pressable>
          )}
        />
      )}
      {acting && info && (
        <MemberActions
          dialogId={dialogId}
          member={acting}
          info={info}
          colors={colors}
          onChanged={onChanged}
          onClose={() => setActing(null)}
        />
      )}
    </View>
  );
}

function Tag({ text, strong, colors }: { text: string; strong?: boolean; colors: Colors }) {
  return (
    <View style={[styles.tag, { backgroundColor: strong ? colors.primarySoft : colors.fill }]}>
      <Text style={[typography.caption2, { color: strong ? colors.primaryText : colors.text3 }]} allowFontScaling={false}>{text}</Text>
    </View>
  );
}

/**
 * 点成员的操作：发消息；群主可任免管理员；群主、管理员可移出（管理员不能移出群主和其他管理员，与网页一致）
 */
function MemberActions({ dialogId, member, info, colors, onChanged, onClose }: {
  dialogId: number; member: Member; info: DialogInfo; colors: Colors; onChanged: (info?: DialogInfo) => void; onClose: () => void;
}) {
  const self = member.userid === info.me;
  const amOwner = info.ownerId === info.me;
  const amDeputy = info.deputyIds.includes(info.me);
  const canKick = !self && (amOwner || (amDeputy && !member.role));
  const canDeputy = amOwner && !self && !member.bot;
  const actions = [
    { icon: UserRound, label: t('查看资料'), run: () => router.push({ pathname: '/user-profile', params: { userid: member.userid } }) },
    !self && { icon: MessageCircle, label: t('发送消息'), run: () => api.openUser(member.userid).catch(failed) },
    canDeputy && {
      icon: member.role === 'deputy' ? ShieldOff : ShieldCheck,
      label: t(member.role === 'deputy' ? '罢免群管理员' : '任命群管理员'),
      run: () => api.setDeputy(dialogId, member.userid, member.role !== 'deputy').then(({ info: next, msg }) => {
        if (msg) showToast({ message: msg });
        onChanged(next);
      }).catch(failed),
    },
    canKick && {
      icon: UserMinus,
      label: t('移出群组'),
      danger: true,
      run: () => Alert.alert(t('移出群组'), t('你确定要将【(*)】移出群组吗？', member.nickname), [
        { text: t('取消'), style: 'cancel' },
        { text: t('移出群组'), style: 'destructive', onPress: () => api.removeMember(dialogId, member.userid).then(() => onChanged()).catch(failed) },
      ]),
    },
  ].filter((item) => !!item);
  return (
    <BottomSheet title={member.nickname} onClose={onClose}>
      {({ close }) => (
        <View style={styles.sheetBody}>
          <View style={[styles.sheetGroup, { backgroundColor: colors.surface2 }]}>
            {actions.map(({ icon, label, danger, run }) => (
              <Pressable
                key={label}
                onPress={() => {
                  close();
                  run();
                }}
                style={({ pressed: down }) => [styles.sheetRow, down && { backgroundColor: colors.fillPressed }]}
              >
                <Icon icon={icon} color={danger ? colors.danger : colors.text2} size={20} />
                <Text style={[typography.body, styles.name, { color: danger ? colors.danger : colors.text }]}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

/**
 * 邀请成员：最近单聊对象或搜索结果，多选后添加；已在群里的显示为不可选
 */
function AddMembers({ dialogId, members, colors }: { dialogId: number; members: Member[] | null; colors: Colors }) {
  const insets = useSafeAreaInsets();
  const [key, setKey] = useState('');
  const [list, setList] = useState<Candidate[] | null>(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<Candidate[]>([]);
  const [saving, setSaving] = useState(false);
  const joined = useMemo(() => new Set((members ?? []).map((m) => m.userid)), [members]);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      api.candidates(key).then((data) => {
        if (stale) return;
        setList(data);
        setError(false);
      }).catch(() => !stale && setError(true));
    }, key ? SEARCH_DELAY : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key]);

  const toggle = (user: Candidate) => {
    if (selected.some((item) => item.userid === user.userid)) {
      setSelected(selected.filter((item) => item.userid !== user.userid));
    } else if (selected.length >= MAX_ADD) {
      showToast({ message: t('最多选择(*)人', MAX_ADD) });
    } else {
      setSelected([...selected, user]);
    }
  };
  const submit = () => {
    setSaving(true);
    api.addMembers(dialogId, selected.map((item) => item.userid)).then(({ msg }) => {
      if (msg) showToast({ message: msg });
      router.back();
    }).catch((e: unknown) => {
      failed(e);
      setSaving(false);
    });
  };
  const canSave = selected.length > 0 && !saving && !!members;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.page, { backgroundColor: colors.surface }]}>
      <PageHeader
        title={t('添加成员')}
        right={(
          <Pressable hitSlop={8} disabled={!canSave} onPress={submit} style={styles.barText}>
            {saving
              ? <ActivityIndicator color={colors.text3} />
              : <Text style={[typography.body, { color: canSave ? colors.primaryText : colors.text4 }]}>{t('添加')}{selected.length > 0 ? ` ${selected.length}` : ''}</Text>}
          </Pressable>
        )}
        colors={colors}
        onBack={() => router.back()}
      />
      <TextInput
        value={key}
        onChangeText={setKey}
        placeholder={t('搜索')}
        placeholderTextColor={colors.text3}
        style={[typography.body, styles.search, { backgroundColor: colors.fill, color: colors.text }]}
      />
      {!list && (error
        ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
        : <ActivityIndicator style={styles.placeholder} color={colors.text3} />)}
      {!!list && (
        <FlatList
          data={list}
          keyExtractor={(item) => String(item.userid)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing.md }}
          ListEmptyComponent={<Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('暂无')}</Text>}
          renderItem={({ item }) => {
            const inGroup = joined.has(item.userid);
            const on = inGroup || selected.some((user) => user.userid === item.userid);
            return (
              <Pressable disabled={inGroup} onPress={() => toggle(item)} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
                <View style={[styles.check, { borderColor: on ? colors.primary : colors.text4 }, on && { backgroundColor: colors.primary }, inGroup && styles.checkLocked]}>
                  {on && <Icon icon={Check} color="#FFFFFF" size={14} />}
                </View>
                <Avatar key={item.userimg} uri={item.userimg} name={item.nickname} color={memberColor(item)} size={40} />
                <Text style={[typography.body, styles.name, { color: colors.text }]} numberOfLines={1}>{item.nickname}</Text>
                {inGroup ? <Text style={[typography.footnote, { color: colors.text3 }]}>{t('已在群中')}</Text> : item.bot && <Tag text={t('机器人')} colors={colors} />}
              </Pressable>
            );
          }}
        />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  barButton: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
  barText: { minWidth: size.touch, height: size.touch, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center' },
  search: { marginHorizontal: spacing.page, marginVertical: spacing.sm, borderRadius: radius.block, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: 40 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: size.rowDouble, paddingHorizontal: spacing.page },
  name: { flex: 1 },
  onlineDot: { position: 'absolute', right: 0, bottom: 0, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  tag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  checkLocked: { opacity: 0.4 },
  sheetBody: { paddingHorizontal: spacing.page, paddingBottom: spacing.md },
  sheetGroup: { borderRadius: radius.card, overflow: 'hidden' },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.lg },
});
