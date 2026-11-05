import { Camera, Check, ChevronLeft, Plus, Search, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { UserAvatar } from '../../ui/Avatar';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { type Colors, inputTypography, pressed, radius, spacing, typography } from '../../ui/tokens';
import { dialogInfoApi, type Candidate } from '../dialog/info/api';
import { pickAvatar } from '../dialog/info/pickAvatar';
import { userApi } from './api';

export const CREATE_GROUP_TEXTS = [
  '创建群组', '创建', '群名称（选填）', '群成员', '添加', '选择成员', '完成', '搜索', '暂无', '加载失败', '机器人', '最多选择(*)人', '操作失败',
] as const;

/** 与网页一致：除自己外最多选 100 人 */
const MAX_MEMBERS = 100;
const MEMBER_SIZE = 48;
const AVATAR_SIZE = 72;
const SEARCH_DELAY = 300;

/**
 * 创建群组：头像、群名称（都可空）与成员（预选对方），创建后打开新群
 * 自己总在群里，不在成员里列出
 */
export function CreateGroupSheet({ initial, colors, onClose }: { initial: Candidate[]; colors: Colors; onClose: () => void }) {
  const [selected, setSelected] = useState<Candidate[]>(initial);
  const [name, setName] = useState('');
  const [image64, setImage64] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);

  const toggle = (user: Candidate) => {
    if (selected.some((item) => item.userid === user.userid)) {
      setSelected(selected.filter((item) => item.userid !== user.userid));
    } else if (selected.length >= MAX_MEMBERS) {
      showToast({ message: t('最多选择(*)人', MAX_MEMBERS) });
    } else {
      setSelected([...selected, user]);
    }
  };

  const changeAvatar = () => {
    pickAvatar().then((next) => next && setImage64(next)).catch(() => showToast({ message: t('操作失败'), type: 'error' }));
  };

  const create = (close: () => void) => {
    setCreating(true);
    userApi.createGroup({ userids: selected.map((user) => user.userid), name: name.trim(), ...(image64 ? { image64 } : {}) }).then(({ dialogId }) => {
      close();
      userApi.openDialog(dialogId).catch(() => {});
    }, (error: unknown) => {
      showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
      setCreating(false);
    });
  };

  if (picking) return <UserPicker selected={selected} colors={colors} onToggle={toggle} onBack={() => setPicking(false)} />;

  const canCreate = selected.length > 0 && !creating;
  return (
    <BottomSheet
      title={t('创建群组')}
      onClose={onClose}
      right={({ close }) => (
        <Pressable disabled={!canCreate} onPress={() => create(close)} hitSlop={8}>
          {creating
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Text style={[typography.callout, styles.action, { color: canCreate ? colors.primaryText : colors.text4 }]}>{t('创建')}</Text>}
        </Pressable>
      )}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.head}>
          <Pressable onPress={changeAvatar} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
            {image64
              ? <Image source={image64} style={styles.avatar} contentFit="cover" />
              : (
                <View style={[styles.avatar, styles.avatarEmpty, { backgroundColor: colors.fill }]}>
                  <Icon icon={Camera} color={colors.text3} size={28} />
                </View>
              )}
          </Pressable>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={t('群名称（选填）')}
            placeholderTextColor={colors.text4}
            returnKeyType="done"
            style={[inputTypography.body, styles.input, { backgroundColor: colors.fill, color: colors.text }]}
          />
        </View>
        <Text style={[typography.footnote, styles.label, { color: colors.text3 }]}>{`${t('群成员')} · ${selected.length + 1}`}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.members} keyboardShouldPersistTaps="handled">
          {selected.map((user) => (
            <Pressable key={user.userid} onPress={() => toggle(user)} style={({ pressed: down }) => [styles.member, down && { opacity: pressed.iconOpacity }]}>
              <UserAvatar userid={user.userid} uri={user.userimg} name={user.nickname} bot={user.bot} size={MEMBER_SIZE} />
              <View style={[styles.remove, { backgroundColor: colors.text3, borderColor: colors.surface }]}>
                <Icon icon={X} color={colors.surface} size={10} />
              </View>
              <Text style={[typography.caption, styles.memberName, { color: colors.text2 }]} numberOfLines={1}>{user.nickname}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => setPicking(true)} style={({ pressed: down }) => [styles.member, down && { opacity: pressed.iconOpacity }]}>
            <View style={[styles.add, { borderColor: colors.text4 }]}>
              <Icon icon={Plus} color={colors.text2} size={22} />
            </View>
            <Text style={[typography.caption, styles.memberName, { color: colors.text2 }]} numberOfLines={1}>{t('添加')}</Text>
          </Pressable>
        </ScrollView>
      </ScrollView>
    </BottomSheet>
  );
}

/** 选成员：没有关键词时为最近的单聊对象，有关键词时搜全部用户（含机器人） */
function UserPicker({ selected, colors, onToggle, onBack }: {
  selected: Candidate[]; colors: Colors; onToggle: (user: Candidate) => void; onBack: () => void;
}) {
  const [key, setKey] = useState('');
  const [list, setList] = useState<Candidate[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      dialogInfoApi.candidates(key).then((data) => {
        if (stale) return;
        setList(data);
        setFailed(false);
      }).catch(() => !stale && setFailed(true));
    }, key ? SEARCH_DELAY : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key]);

  return (
    <BottomSheet
      title={t('选择成员')}
      fill
      list
      onClose={onBack}
      left={(
        <Pressable onPress={onBack} hitSlop={10} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
          <Icon icon={ChevronLeft} color={colors.text2} size={24} />
        </Pressable>
      )}
      right={(
        <Pressable onPress={onBack} hitSlop={8}>
          <Text style={[typography.callout, styles.action, { color: colors.primaryText }]}>{t('完成')}</Text>
        </Pressable>
      )}
    >
      {({ bottom }) => (
      <View style={styles.pickBody}>
        <View style={[styles.search, { backgroundColor: colors.fill }]}>
          <Icon icon={Search} color={colors.text3} size={16} />
          <TextInput
            value={key}
            onChangeText={setKey}
            placeholder={t('搜索')}
            placeholderTextColor={colors.text4}
            style={[inputTypography.body, styles.searchInput, { color: colors.text }]}
          />
        </View>
        {!list && !failed && <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
        {!list && failed && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>}
        {list?.length === 0 && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('暂无')}</Text>}
        {!!list?.length && (
          <FlatList
            data={list}
            extraData={selected}
            keyExtractor={(user) => String(user.userid)}
            keyboardShouldPersistTaps="handled"
            style={styles.pickList}
            contentContainerStyle={{ paddingBottom: bottom }}
            renderItem={({ item }) => {
              const on = selected.some((user) => user.userid === item.userid);
              return (
                <Pressable onPress={() => onToggle(item)} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
                  <UserAvatar userid={item.userid} uri={item.userimg} name={item.nickname} bot={item.bot} size={32} />
                  <Text style={[typography.body, styles.name, { color: colors.text }]} numberOfLines={1}>{item.nickname}</Text>
                  {item.bot && <Text style={[typography.caption, { color: colors.text3 }]}>{t('机器人')}</Text>}
                  <View style={[styles.check, on ? { backgroundColor: colors.primary, borderColor: colors.primary } : { borderColor: colors.text4 }]}>
                    {on && <Icon icon={Check} color={colors.surface} size={14} />}
                  </View>
                </Pressable>
              );
            }}
          />
        )}
      </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: spacing.lg, gap: spacing.md },
  action: { fontWeight: '600' },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.page },
  avatar: { width: AVATAR_SIZE, height: AVATAR_SIZE, borderRadius: AVATAR_SIZE / 2 },
  avatarEmpty: { alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, height: 44, paddingHorizontal: spacing.md, borderRadius: radius.block },
  label: { marginHorizontal: spacing.page, marginTop: spacing.xs },
  members: { gap: spacing.md, paddingHorizontal: spacing.page },
  member: { width: MEMBER_SIZE + spacing.sm, alignItems: 'center', gap: spacing.xs },
  add: { width: MEMBER_SIZE, height: MEMBER_SIZE, borderRadius: MEMBER_SIZE / 2, borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  remove: { position: 'absolute', top: 0, right: 0, width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  memberName: { maxWidth: MEMBER_SIZE + spacing.sm },
  pickBody: { flex: 1, gap: spacing.sm },
  search: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 36, marginHorizontal: spacing.page, paddingHorizontal: spacing.md, borderRadius: radius.block },
  searchInput: { flex: 1, paddingVertical: 0 },
  placeholder: { marginTop: spacing.xxl, textAlign: 'center' },
  pickList: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.page, paddingVertical: spacing.sm },
  name: { flex: 1 },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
