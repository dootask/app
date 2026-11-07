import { router, useFocusEffect } from 'expo-router';
import { BellOff, Bot, Check, ChevronRight, Eye, EyeOff, Flag, ImageUp, Images, MailOpen, Palette, Pin, Plus, Search, UserRoundCog, UsersRound, VenetianMask, type LucideIcon } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { showDialog } from '../../../ui/Dialog';
import { DialogAvatar, UserAvatar } from '../../../ui/Avatar';
import { BottomSheet } from '../../../ui/BottomSheet';
import { Icon } from '../../../ui/Icon';
import { t, useTranslations } from '../../../ui/i18n';
import { ListRow, ListSection } from '../../../ui/List';
import { PageHeader } from '../../../ui/PageHeader';
import { type Colors, inputTypography, pressed, radius, size, spacing, typography, useColors } from '../../../ui/tokens';
import { openMediaPreview } from '../../media';
import { useBackToWeb } from '../../shared-webview/useBackToWeb';
import { useCoverTopLayer } from '../../shared-webview/useCoverTopLayer';
import { userApi, type UserTag } from '../../user/api';
import { CREATE_GROUP_TEXTS, CreateGroupSheet } from '../../user/CreateGroupSheet';
import { ADD_MEMBERS_TEXTS, AddMembersSheet } from './AddMembersSheet';
import { openUserProfile } from '../../user/openUserProfile';
import { dialogInfoApi as api, GROUP_TYPE_TEXTS, type DialogInfo, type Member } from './api';
import { dialogInfoCache } from './infoCache';
import { AnonSheet } from './AnonSheet';
import { LINKED_ICONS } from '../msgTypeIcons';
import { pickAvatar } from './pickAvatar';

const TEXTS = [
  '会话将从消息列表中隐藏，收到新消息时会重新出现', '不显示',
  ...CREATE_GROUP_TEXTS,
  ...ADD_MEMBERS_TEXTS,
  '搜索消息', '聊天内容', '匿名消息', '发送匿名消息', '匿名发送', '匿名消息将通过匿名消息（机器人）发送给对方，不会记录你的任何身份信息', '举报投诉', ...Object.values(GROUP_TYPE_TEXTS), '聊天资料', '群组设置', '共(*)人', '机器人', '群成员', '查看全部', '添加', '置顶该聊天', '消息免打扰', '标记未读', '标记已读',
  '颜色', '默认', '不显示该会话', '创建群组', '机器人设置', '转让群主', '退出群组', '解散群组', '群名称', '群头像', '完成', '取消', '操作失败', '加载失败',
  '你确定要退出群组吗？', '你确定要解散【(*)】群组吗？', '打开项目', '打开任务', '打开OKR', '查看头像', '修改头像',
] as const;

/** 关联对象的入口 */
const LINKED_ROWS: Record<Exclude<DialogInfo['linked'], ''>, { icon: LucideIcon; label: string }> = {
  project: { icon: LINKED_ICONS.project, label: '打开项目' },
  task: { icon: LINKED_ICONS.task, label: '打开任务' },
  okr: { icon: LINKED_ICONS.okr, label: '打开OKR' },
};

/** 单聊资料卡名字下最多显示几个个性标签（按认可数排在前面的） */
const PEER_TAGS = 6;

/** 成员预览每行几个、最多几行 */
const GRID_COLUMNS = 5;
const GRID_ROWS = 2;

function failed(error: unknown) {
  showToast({ message: (error instanceof Error && error.message) || t('操作失败'), type: 'error' });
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
  // 首帧先用会话页预取的（或上次看到的），聚焦后再刷新
  const [info, setInfoState] = useState(() => dialogInfoCache.info(dialogId));
  const [error, setError] = useState(false);
  /** null 为还没取到（成员区显示骨架） */
  const [members, setMembers] = useState(() => dialogInfoCache.members(dialogId));
  const [peerTags, setPeerTags] = useState<UserTag[]>(() => info?.peer?.bot === false ? info.peer.tags.slice(0, PEER_TAGS) : []);
  const [sheet, setSheet] = useState<'rename' | 'color' | 'anon' | 'avatar' | 'createGroup' | 'addMembers' | null>(null);
  const [uploading, setUploading] = useState(false);

  const setInfo = useCallback((next: DialogInfo) => {
    dialogInfoCache.saveInfo(dialogId, next);
    setInfoState(next);
  }, [dialogId]);

  // 从成员页回来时成员、群主可能变了，每次回到本页都刷新
  useFocusEffect(useCallback(() => {
    let stale = false;
    api.info(dialogId).then((data) => {
      if (stale) return;
      setInfo(data);
      setError(false);
      if (data.type === 'group') {
        api.members(dialogId).then((list) => {
          dialogInfoCache.saveMembers(dialogId, list);
          if (!stale) setMembers(list);
        }).catch(() => !stale && setMembers((prev) => prev ?? []));
      }
      // 先显示缓存的标签再取最新；从对方资料页改了标签再回来也要更新
      if (data.peer && !data.peer.bot) {
        setPeerTags(data.peer.tags.slice(0, PEER_TAGS));
        userApi.tags(data.peer.userid).then(({ list }) => !stale && setPeerTags(list.slice(0, PEER_TAGS))).catch(() => {});
      }
    }).catch(() => !stale && setError(true));
    return () => {
      stale = true;
    };
  }, [dialogId, setInfo]));

  const apply = useCallback((request: Promise<{ info: DialogInfo }>) => {
    request.then(({ info: next }) => setInfo(next)).catch(failed);
  }, [setInfo]);

  if (!info) {
    return error ? (
      <View style={[styles.page, { backgroundColor: colors.bg }]}>
        <PageHeader title="" divider={false} colors={colors} onBack={() => router.back()} />
        <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>
      </View>
    ) : <InfoBlank colors={colors} />;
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
    showDialog({ title: title, message: message, buttons: [
      { text: t('取消'), style: 'cancel' },
      { text: action, style: 'destructive', onPress: onConfirm },
    ] });
  };
  // 加人之后：人数与成员都变了
  const refreshMembers = () => {
    Promise.all([api.info(dialogId), api.members(dialogId)]).then(([next, list]) => {
      setInfo(next);
      dialogInfoCache.saveMembers(dialogId, list);
      setMembers(list);
    }).catch(() => {});
  };
  const openMembers = (mode?: 'transfer') => {
    router.push({ pathname: '/dialog-members', params: { dialogId, ...(mode ? { mode } : {}) } });
  };

  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      <PageHeader title={t(group ? '群组设置' : '聊天资料')} divider={false} colors={colors} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxl }}>
        {group ? (
          <View style={styles.profile}>
            <Pressable
              disabled={uploading || (!can.avatar && !info.avatar)}
              onPress={onAvatar}
              accessibilityLabel={t('群头像')}
              style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}
            >
              <DialogAvatar uri={info.avatar} groupType={info.groupType} size={64} />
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
            onPress={() => peer && openUserProfile(peer.userid, { userid: peer.userid, nickname: info.name, userimg: info.avatar, bot: peer.bot })}
            style={({ pressed: down }) => [styles.profile, down && { backgroundColor: colors.fillPressed }]}
          >
            {peer ? <UserAvatar uri={info.avatar} name={info.name} size={64} /> : <DialogAvatar person size={64} />}
            <View style={styles.profileTexts}>
              <Text style={[typography.title2, { color: colors.text }]} numberOfLines={2}>{info.name}</Text>
              {peer?.bot && <Text style={[typography.footnote, { color: colors.text3 }]}>{t('机器人')}</Text>}
              {peerTags.length > 0 && (
                <View style={styles.tags}>
                  {peerTags.map((tag) => (
                    <Text
                      key={tag.id}
                      style={[typography.caption, styles.tag, { color: tag.recognized ? colors.primaryText : colors.text2, backgroundColor: tag.recognized ? colors.primarySoft : colors.fill }]}
                      numberOfLines={1}
                    >
                      {tag.name}
                    </Text>
                  ))}
                </View>
              )}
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
            onMember={(member) => openUserProfile(member.userid, member)}
            onAdd={() => setSheet('addMembers')}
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
          {(can.editBot || can.editPrompt) && (
            <ListRow icon={Bot} label={t('机器人设置')} chevron onPress={() => router.push({ pathname: '/bot-settings', params: { dialogId } })} colors={colors} />
          )}
          {can.createGroup && !!peer && (
            <ListRow
              icon={UsersRound}
              label={t('创建群组')}
              chevron
              onPress={() => setSheet('createGroup')}
              colors={colors}
            />
          )}
          {can.transfer && <ListRow icon={UserRoundCog} label={t('转让群主')} chevron onPress={() => openMembers('transfer')} colors={colors} />}
          {can.anon && <ListRow icon={VenetianMask} label={t('匿名消息')} chevron onPress={() => setSheet('anon')} colors={colors} />}
          {can.report && <ListRow icon={Flag} label={t('举报投诉')} chevron onPress={() => router.push({ pathname: '/dialog-report', params: { dialogId } })} colors={colors} />}
          {!info.top && <ListRow icon={EyeOff} label={t('不显示该会话')} onPress={() => confirm(t('不显示该会话'), t('会话将从消息列表中隐藏，收到新消息时会重新出现'), t('不显示'), () => leaveAfter(api.hide(dialogId)))} colors={colors} />}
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
      {sheet === 'createGroup' && !!peer && (
        <CreateGroupSheet
          // 和自己的单聊不带入对方（自己已默认在群里），与网页一致
          initial={peer.userid === info.me ? [] : [{ userid: peer.userid, nickname: info.name, userimg: info.avatar, bot: peer.bot }]}
          colors={colors}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'addMembers' && (
        <AddMembersSheet dialogId={dialogId} members={members ?? []} colors={colors} onAdded={refreshMembers} onClose={() => setSheet(null)} />
      )}
      {sheet === 'anon' && !!peer && <AnonSheet userid={peer.userid} colors={colors} onClose={() => setSheet(null)} />}
      {sheet === 'avatar' && (
        <BottomSheet title={t('群头像')} onClose={() => setSheet(null)}>
          {({ close }) => (
            <View style={styles.sheetList}>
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
          )}
        </BottomSheet>
      )}
      {sheet === 'color' && (
        <BottomSheet title={t('颜色')} onClose={() => setSheet(null)}>
          {({ close }) => (
            <ScrollView contentContainerStyle={styles.sheetList}>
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
            </ScrollView>
          )}
        </BottomSheet>
      )}
    </View>
  );
}

/** 没有缓存时的首帧：资料卡与两组设置行的占位，取到后原地换成内容 */
function InfoBlank({ colors }: { colors: Colors }) {
  const bar = { backgroundColor: colors.fill };
  return (
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      <PageHeader title="" divider={false} colors={colors} onBack={() => router.back()} />
      <View style={styles.profile}>
        <View style={[styles.blankAvatar, bar]} />
        <View style={styles.profileTexts}>
          <View style={[styles.blankLine, { height: typography.title2.lineHeight }]}>
            <View style={[styles.blankBar, { width: 140 }, bar]} />
          </View>
          <View style={[styles.blankLine, { height: typography.footnote.lineHeight }]}>
            <View style={[styles.blankBar, { width: 72 }, bar]} />
          </View>
        </View>
      </View>
      {BLANK_SECTIONS.map((widths, section) => (
        <View key={section} style={[styles.blankSection, { borderTopColor: colors.bg }]}>
          {widths.map((width) => (
            <View key={width} style={styles.blankRow}>
              <View style={[styles.blankIcon, bar]} />
              <View style={[styles.blankBar, { width }, bar]} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/** 占位行的文字宽度（每组一行一个，宽度互不相同，兼作 key） */
const BLANK_SECTIONS = [[96, 80, 72, 56], [88, 64, 104]];

/** 成员预览：前几位成员头像 + 添加，点头像看资料，标题行点开全部成员（移出、设管理员等操作在全部成员里） */
function MemberGrid({ members, people, canAdd, colors, onAll, onAdd, onMember }: {
  members: Member[] | null; people: number; canAdd: boolean; colors: Colors; onAll: () => void; onAdd: () => void; onMember: (member: Member) => void;
}) {
  const slots = GRID_COLUMNS * GRID_ROWS - (canAdd ? 1 : 0);
  const shown = members?.slice(0, slots) ?? [];
  // 成员没取到前按群人数先占好位置，取到后原地换成头像，不再撑开跳动
  const skeletons = members ? 0 : Math.min(people, slots);
  return (
    <View style={[styles.members, { borderTopColor: colors.bg }]}>
      <ListRow label={t('群成员')} value={t('查看全部')} chevron onPress={onAll} colors={colors} />
      <View style={styles.grid}>
        {shown.map((member) => (
          <Pressable
            key={member.userid}
            onPress={() => onMember(member)}
            style={({ pressed: down }) => [styles.tile, down && { opacity: pressed.iconOpacity }]}
          >
            <UserAvatar uri={member.userimg} name={member.nickname} size={48} />
            <Text style={[typography.caption, styles.tileName, { color: colors.text2 }]} numberOfLines={1}>{member.nickname}</Text>
          </Pressable>
        ))}
        {Array.from({ length: skeletons }, (_, i) => (
          <View key={`skeleton-${i}`} style={styles.tile}>
            <View style={[styles.skeletonAvatar, { backgroundColor: colors.fill }]} />
            <View style={styles.skeletonNameBox}>
              <View style={[styles.skeletonName, { backgroundColor: colors.fill }]} />
            </View>
          </View>
        ))}
        {canAdd && (
          <Pressable onPress={onAdd} style={({ pressed: down }) => [styles.tile, down && { opacity: pressed.iconOpacity }]}>
            <View style={[styles.addTile, { borderColor: colors.text4 }]}>
              <Icon icon={Plus} color={colors.text3} size={22} />
            </View>
            <Text style={[typography.caption, styles.tileName, { color: colors.text3 }]} numberOfLines={1}>{t('添加')}</Text>
          </Pressable>
        )}
      </View>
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
          style={[inputTypography.body, styles.input, { backgroundColor: colors.fill, color: colors.text }]}
        />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  anonInput: { minHeight: 120, maxHeight: 200, borderRadius: radius.block, padding: spacing.md },
  page: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, paddingHorizontal: spacing.page, paddingVertical: spacing.xl },
  profileTexts: { flex: 1, gap: spacing.xs },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  tag: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill, overflow: 'hidden' },
  avatarBusy: { ...StyleSheet.absoluteFill, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  members: { borderTopWidth: spacing.sm, paddingTop: spacing.xs },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: spacing.sm, paddingBottom: spacing.md },
  // 按百分比分列：按屏宽算的定宽累加有小数误差，最后一列会被挤到下一行
  tile: { width: `${100 / GRID_COLUMNS}%`, alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xs },
  tileName: { maxWidth: '90%' },
  skeletonAvatar: { width: 48, height: 48, borderRadius: 24 },
  // 与名字一行同高（caption 行高 16）
  skeletonNameBox: { height: typography.caption.lineHeight, justifyContent: 'center' },
  skeletonName: { width: 36, height: 10, borderRadius: 5 },
  addTile: { width: 48, height: 48, borderRadius: 24, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  blankAvatar: { width: 64, height: 64, borderRadius: 32 },
  blankLine: { justifyContent: 'center' },
  blankBar: { height: 10, borderRadius: 5 },
  blankSection: { borderTopWidth: spacing.sm, paddingVertical: spacing.xs },
  blankRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, minHeight: size.rowSingle },
  blankIcon: { width: 22, height: 22, borderRadius: 6 },
  colorDot: { width: 12, height: 12, borderRadius: 6 },
  colorDotLarge: { width: 20, height: 20, borderRadius: 10 },
  sheetBody: { paddingHorizontal: spacing.page, paddingBottom: spacing.md, gap: spacing.md },
  sheetList: { paddingBottom: spacing.md },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.lg },
  sheetLabel: { flex: 1 },
  input: { borderRadius: radius.block, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: 44 },
});
