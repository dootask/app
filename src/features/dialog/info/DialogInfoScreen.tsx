import { router, useFocusEffect } from 'expo-router';
import { BellOff, Bot, Check, ChevronRight, Eye, EyeOff, Flag, FolderKanban, ImageUp, Images, MailOpen, Palette, Pin, Plus, Search, SquareCheckBig, SquarePen, Target, UserRoundCog, UsersRound, VenetianMask, type LucideIcon } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { Avatar, userAvatarColor } from '../../../ui/Avatar';
import { BottomSheet } from '../../../ui/BottomSheet';
import { Icon } from '../../../ui/Icon';
import { t, useTranslations } from '../../../ui/i18n';
import { ListRow, ListSection } from '../../../ui/List';
import { PageHeader } from '../../../ui/PageHeader';
import { avatarColors, pressed, radius, spacing, typography, useColors, type Colors } from '../../../ui/tokens';
import { openMediaPreview } from '../../media';
import { useBackToWeb } from '../../shared-webview/useBackToWeb';
import { useCoverTopLayer } from '../../shared-webview/useCoverTopLayer';
import { userApi } from '../../user/api';
import { dialogInfoApi as api, GROUP_TYPE_TEXTS, type DialogInfo, type Member } from './api';
import { AnonSheet } from './AnonSheet';
import { pickAvatar } from './pickAvatar';

const TEXTS = [
  '搜索消息', '聊天内容', '匿名消息', '发送匿名消息', '匿名发送', '匿名消息将通过匿名消息（机器人）发送给对方，不会记录你的任何身份信息', '举报投诉', ...Object.values(GROUP_TYPE_TEXTS), '聊天资料', '群组设置', '共(*)人', '机器人', '群成员', '查看全部', '添加', '置顶该聊天', '消息免打扰', '标记未读', '标记已读',
  '颜色', '默认', '不显示该会话', '创建群组', '修改资料', '修改提示词', '转让群主', '退出群组', '解散群组', '群名称', '群头像', '完成', '取消', '操作失败', '加载失败',
  '你确定要退出群组吗？', '你确定要解散【(*)】群组吗？', '打开项目', '打开任务', '打开OKR', '查看头像', '修改头像',
] as const;

/** 关联对象的入口 */
const LINKED_ROWS: Record<Exclude<DialogInfo['linked'], ''>, { icon: LucideIcon; label: string }> = {
  project: { icon: FolderKanban, label: '打开项目' },
  task: { icon: SquareCheckBig, label: '打开任务' },
  okr: { icon: Target, label: '打开OKR' },
};

/** 成员预览每行几个、最多几行 */
const GRID_COLUMNS = 5;
const GRID_ROWS = 2;

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败') });
}

function groupColor(groupType: string): string {
  return avatarColors.group[groupType as keyof typeof avatarColors.group] ?? avatarColors.group.default;
}

/**
 * 会话信息页（会话页点标题或右上角进入）：群资料、成员预览、会话设置、群管理
 */
export function DialogInfoScreen({ dialogId }: { dialogId: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const backToWeb = useBackToWeb();
  const [info, setInfo] = useState<DialogInfo | null>(null);
  const [error, setError] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [sheet, setSheet] = useState<'rename' | 'color' | 'anon' | 'avatar' | null>(null);
  const [uploading, setUploading] = useState(false);

  // 从成员页回来时成员、群主可能变了，每次回到本页都刷新
  useFocusEffect(useCallback(() => {
    let stale = false;
    api.info(dialogId).then((data) => {
      if (stale) return;
      setInfo(data);
      setError(false);
      if (data.type === 'group') api.members(dialogId).then((list) => !stale && setMembers(list)).catch(() => {});
    }).catch(() => !stale && setError(true));
    return () => {
      stale = true;
    };
  }, [dialogId]));

  const apply = useCallback((request: Promise<{ info: DialogInfo }>) => {
    request.then(({ info: next }) => setInfo(next)).catch(failed);
  }, []);

  if (!info) {
    return (
      <View style={[styles.page, { backgroundColor: colors.bg }]}>
        <PageHeader title="" colors={colors} onBack={() => router.back()} />
        {error
          ? <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
          : <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
      </View>
    );
  }

  const group = info.type === 'group';
  const { can, peer } = info;
  const color = info.colors.find((item) => item.value === info.color) ?? info.colors[0];

  const changeAvatar = () => {
    pickAvatar().then((image64) => {
      if (!image64) return;
      setUploading(true);
      return api.setAvatar(dialogId, image64).then(({ info: next }) => setInfo(next));
    }).catch(failed).finally(() => setUploading(false));
  };
  const viewAvatar = () => openMediaPreview({ kind: 'pictures', paths: [info.avatar], position: 0, language: info.language });
  /** 点群头像：能改的先选看还是改（没有头像图时直接改），不能改的直接看大图 */
  const onAvatar = () => {
    if (!can.avatar) viewAvatar();
    else if (!info.avatar) changeAvatar();
    else setSheet('avatar');
  };
  const leaveAfter = (request: Promise<unknown>) => {
    request.then(backToWeb).catch(failed);
  };
  const confirm = (title: string, message: string | undefined, action: string, onConfirm: () => void) => {
    Alert.alert(title, message, [
      { text: t('取消'), style: 'cancel' },
      { text: action, style: 'destructive', onPress: onConfirm },
    ]);
  };
  const openMembers = (mode?: 'transfer') => {
    router.push({ pathname: '/dialog-members', params: { dialogId, ...(mode ? { mode } : {}) } });
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.bg }]}>
      <PageHeader title={t(group ? '群组设置' : '聊天资料')} colors={colors} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + spacing.xxl }]}>
        {group ? (
          <View style={[styles.profile, { backgroundColor: colors.surface }]}>
            <Pressable
              disabled={uploading || (!can.avatar && !info.avatar)}
              onPress={onAvatar}
              accessibilityLabel={t('群头像')}
              style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}
            >
              <Avatar key={info.avatar} uri={info.avatar} name={info.name} color={groupColor(info.groupType)} size={64} />
              {uploading && (
                <View style={[styles.avatarBusy, { backgroundColor: colors.mediaScrim }]}>
                  <ActivityIndicator color="#FFFFFF" />
                </View>
              )}
            </Pressable>
            <Pressable
              disabled={!can.rename}
              onPress={() => setSheet('rename')}
              style={({ pressed: down }) => [styles.profileTexts, down && { opacity: pressed.iconOpacity }]}
            >
              <Text style={[typography.title2, { color: colors.text }]} numberOfLines={2}>{info.name}</Text>
              <Text style={[typography.footnote, { color: colors.text3 }]}>
                {[GROUP_TYPE_TEXTS[info.groupType] && t(GROUP_TYPE_TEXTS[info.groupType]), t('共(*)人', info.people)].filter(Boolean).join(' · ')}
              </Text>
            </Pressable>
          </View>
        ) : (
          // 单聊：点资料卡看对方资料
          <Pressable
            disabled={!peer}
            onPress={() => peer && router.push({ pathname: '/user-profile', params: { userid: peer.userid } })}
            style={({ pressed: down }) => [styles.profile, { backgroundColor: down ? colors.fillPressed : colors.surface }]}
          >
            <Avatar key={info.avatar} uri={info.avatar} name={info.name} color={peer?.bot ? avatarColors.bot : userAvatarColor(peer?.userid ?? 0)} size={64} />
            <View style={styles.profileTexts}>
              <Text style={[typography.title2, { color: colors.text }]} numberOfLines={2}>{info.name}</Text>
              {peer?.bot && <Text style={[typography.footnote, { color: colors.text3 }]}>{t('机器人')}</Text>}
            </View>
            {!!peer && <Icon icon={ChevronRight} color={colors.text4} size={18} />}
          </Pressable>
        )}

        {group && (
          <MemberGrid
            members={members}
            people={info.people}
            canAdd={can.addMember}
            colors={colors}
            onAll={() => openMembers()}
            onAdd={() => router.push({ pathname: '/dialog-members', params: { dialogId, mode: 'add' } })}
          />
        )}

        <ListSection icons colors={colors}>
          <ListRow icon={Pin} label={t('置顶该聊天')} switchValue={info.top} onSwitch={() => apply(api.setTop(dialogId))} colors={colors} />
          <ListRow
            icon={BellOff}
            label={t('消息免打扰')}
            switchValue={info.silence}
            onSwitch={(on) => apply(api.setSilence(dialogId, on))}
            disabled={info.silenceLocked}
            colors={colors}
          />
          <ListRow icon={MailOpen} label={t(info.unread ? '标记已读' : '标记未读')} onPress={() => apply(api.markUnread(dialogId))} colors={colors} />
          <ListRow
            icon={Palette}
            label={t('颜色')}
            value={color?.value ? color.name : t('默认')}
            trailing={!!color?.value && <View style={[styles.colorDot, { backgroundColor: color.primary ?? color.value }]} />}
            chevron
            onPress={() => setSheet('color')}
            colors={colors}
          />
        </ListSection>

        <ListSection icons colors={colors}>
          {!!info.linked && (
            <ListRow
              icon={LINKED_ROWS[info.linked].icon}
              label={t(LINKED_ROWS[info.linked].label)}
              chevron
              onPress={() => api.openLinked(dialogId).then(({ leave }) => leave && backToWeb()).catch(failed)}
              colors={colors}
            />
          )}
          <ListRow icon={Search} label={t('搜索消息')} chevron onPress={() => router.push({ pathname: '/dialog-search', params: { dialogId } })} colors={colors} />
          {info.mediaTypes.length > 0 && (
            <ListRow icon={Images} label={t('聊天内容')} chevron onPress={() => router.push({ pathname: '/dialog-media', params: { dialogId, types: info.mediaTypes.join(',') } })} colors={colors} />
          )}
          {can.editBot && <ListRow icon={Bot} label={t('修改资料')} chevron onPress={() => router.push({ pathname: '/bot-edit', params: { dialogId } })} colors={colors} />}
          {can.editPrompt && (
            <ListRow icon={SquarePen} label={t('修改提示词')} chevron onPress={() => router.push({ pathname: '/bot-prompt', params: { dialogId } })} colors={colors} />
          )}
          {can.createGroup && !!peer && (
            <ListRow
              icon={UsersRound}
              label={t('创建群组')}
              chevron
              onPress={() => userApi.createGroup(peer.userid).then(({ leave }) => leave && backToWeb()).catch(failed)}
              colors={colors}
            />
          )}
          {can.transfer && <ListRow icon={UserRoundCog} label={t('转让群主')} chevron onPress={() => openMembers('transfer')} colors={colors} />}
          {can.anon && <ListRow icon={VenetianMask} label={t('匿名消息')} chevron onPress={() => setSheet('anon')} colors={colors} />}
          {can.report && <ListRow icon={Flag} label={t('举报投诉')} chevron onPress={() => router.push({ pathname: '/dialog-report', params: { dialogId } })} colors={colors} />}
          {!info.top && <ListRow icon={EyeOff} label={t('不显示该会话')} onPress={() => leaveAfter(api.hide(dialogId))} colors={colors} />}
        </ListSection>

        <ListSection colors={colors}>
          {can.exit && (
            <ListRow danger label={t('退出群组')} onPress={() => confirm(t('你确定要退出群组吗？'), undefined, t('退出群组'), () => leaveAfter(api.exit(dialogId)))} colors={colors} />
          )}
          {can.disband && (
            <ListRow
              danger
              label={t('解散群组')}
              onPress={() => confirm(t('你确定要解散【(*)】群组吗？', info.name), undefined, t('解散群组'), () => leaveAfter(api.disband(dialogId)))}
              colors={colors}
            />
          )}
        </ListSection>
      </ScrollView>

      {sheet === 'rename' && (
        <RenameSheet name={info.name} colors={colors} onSubmit={(name) => api.rename(dialogId, name).then(({ info: next }) => setInfo(next))} onClose={() => setSheet(null)} />
      )}
      {sheet === 'anon' && !!peer && <AnonSheet userid={peer.userid} colors={colors} onClose={() => setSheet(null)} />}
      {sheet === 'avatar' && (
        <BottomSheet title={t('群头像')} onClose={() => setSheet(null)}>
          {({ close }) => (
            <View style={styles.sheetBody}>
              <View style={[styles.sheetGroup, { backgroundColor: colors.surface2 }]}>
                {[
                  { icon: Eye, label: t('查看头像'), run: viewAvatar },
                  { icon: ImageUp, label: t('修改头像'), run: changeAvatar },
                ].map(({ icon, label, run }) => (
                  <Pressable
                    key={label}
                    onPress={() => {
                      close();
                      run();
                    }}
                    style={({ pressed: down }) => [styles.sheetRow, down && { backgroundColor: colors.fillPressed }]}
                  >
                    <Icon icon={icon} color={colors.text2} size={20} />
                    <Text style={[typography.body, styles.sheetLabel, { color: colors.text }]}>{label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
        </BottomSheet>
      )}
      {sheet === 'color' && (
        <BottomSheet title={t('颜色')} onClose={() => setSheet(null)}>
          {({ close }) => (
            <ScrollView contentContainerStyle={styles.sheetBody}>
              <View style={[styles.sheetGroup, { backgroundColor: colors.surface2 }]}>
                {info.colors.map((item) => (
                  <Pressable
                    key={item.value || 'default'}
                    onPress={() => {
                      close();
                      if (item.value !== info.color) apply(api.setColor(dialogId, item.value));
                    }}
                    style={({ pressed: down }) => [styles.sheetRow, down && { backgroundColor: colors.fillPressed }]}
                  >
                    <View style={[styles.colorDot, styles.colorDotLarge, item.value ? { backgroundColor: item.primary ?? item.value } : { borderColor: colors.text4, borderWidth: 1 }]} />
                    <Text style={[typography.body, styles.sheetLabel, { color: colors.text }]}>{item.value ? item.name : t('默认')}</Text>
                    {item.value === info.color && <Icon icon={Check} color={colors.primary} size={20} />}
                  </Pressable>
                ))}
              </View>
            </ScrollView>
          )}
        </BottomSheet>
      )}
    </View>
  );
}

/** 成员预览：前几位成员头像 + 添加，标题行点开全部成员 */
function MemberGrid({ members, people, canAdd, colors, onAll, onAdd }: {
  members: Member[]; people: number; canAdd: boolean; colors: Colors; onAll: () => void; onAdd: () => void;
}) {
  const { width } = useWindowDimensions();
  const tileWidth = (width - spacing.page * 2 - spacing.sm * 2) / GRID_COLUMNS;
  const shown = members.slice(0, GRID_COLUMNS * GRID_ROWS - (canAdd ? 1 : 0));
  return (
    <View style={[styles.card, { backgroundColor: colors.surface }]}>
      <ListRow label={t('群成员')} value={t('查看全部')} chevron onPress={onAll} colors={colors} />
      <View style={styles.grid}>
        {shown.map((member) => (
          <View key={member.userid} style={[styles.tile, { width: tileWidth }]}>
            <Avatar key={member.userimg} uri={member.userimg} name={member.nickname} color={member.bot ? avatarColors.bot : userAvatarColor(member.userid)} size={48} />
            <Text style={[typography.caption, styles.tileName, { color: colors.text2 }]} numberOfLines={1}>{member.nickname}</Text>
          </View>
        ))}
        {canAdd && (
          <Pressable onPress={onAdd} style={({ pressed: down }) => [styles.tile, { width: tileWidth }, down && { opacity: pressed.iconOpacity }]}>
            <View style={[styles.addTile, { borderColor: colors.text4 }]}>
              <Icon icon={Plus} color={colors.text3} size={22} />
            </View>
            <Text style={[typography.caption, styles.tileName, { color: colors.text3 }]} numberOfLines={1}>{t('添加')}</Text>
          </Pressable>
        )}
      </View>
      {members.length === 0 && people > 0 && <ActivityIndicator style={styles.gridLoading} color={colors.text3} />}
    </View>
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
      title={t('群名称')}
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
          maxLength={100}
          placeholderTextColor={colors.text3}
          style={[typography.body, styles.input, { backgroundColor: colors.fill, color: colors.text }]}
        />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  anonInput: { minHeight: 120, maxHeight: 200, borderRadius: radius.block, padding: spacing.md },
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  body: { paddingTop: spacing.md, gap: spacing.xl },
  profile: { marginHorizontal: spacing.page, borderRadius: radius.card, flexDirection: 'row', alignItems: 'center', gap: spacing.lg, padding: spacing.lg },
  profileTexts: { flex: 1, gap: spacing.xs },
  avatarBusy: { ...StyleSheet.absoluteFill, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  card: { marginHorizontal: spacing.page, borderRadius: radius.card, overflow: 'hidden' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: spacing.sm, paddingBottom: spacing.md },
  gridLoading: { paddingBottom: spacing.lg },
  tile: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xs },
  tileName: { maxWidth: '90%' },
  addTile: { width: 48, height: 48, borderRadius: 24, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  colorDot: { width: 12, height: 12, borderRadius: 6 },
  colorDotLarge: { width: 20, height: 20, borderRadius: 10 },
  sheetBody: { paddingHorizontal: spacing.page, paddingBottom: spacing.md, gap: spacing.md },
  sheetGroup: { borderRadius: radius.card, overflow: 'hidden' },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.lg },
  sheetLabel: { flex: 1 },
  input: { borderRadius: radius.block, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: 44 },
});
