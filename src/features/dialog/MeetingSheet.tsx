import { Mic, MicOff, Plus, Video, VideoOff, X, type LucideIcon } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { UserAvatar } from '../../ui/Avatar';
import { BottomSheet } from '../../ui/BottomSheet';
import { FilledInput } from '../../ui/FilledInput';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { type Colors, pressed, radius, spacing, typography } from '../../ui/tokens';
import type { WebMember, WebUser } from './message/types';
import { USER_PICKER_TEXTS, UserPicker } from '../user/UserPicker';
import { MemberPicker } from './TodoSetSheet';

export const MEETING_SHEET_TEXTS = [
  ...USER_PICKER_TEXTS,
  '新会议', '加入会议', '开始', '加入', '会议主题（选填）', '邀请成员', '麦克风', '摄像头', '已开启', '已关闭', '最多邀请(*)人', '添加', '会议频道ID', '请输入会议频道ID',
] as const;

/** 与网页一致：一次最多邀请的人数、主题长度 */
export const INVITE_MAX = 20;
const NAME_MAX = 50;
const MEMBER_SIZE = 48;

/** 邀请名单：fixed（自己）总在且不能移出，最多 INVITE_MAX 人 */
export function useInviteList(initial: number[], fixed?: number) {
  const [invited, setInvited] = useState(initial);
  const toggle = (userid: number) => {
    if (userid === fixed) return;
    if (invited.includes(userid)) {
      setInvited(invited.filter((id) => id !== userid));
    } else if (invited.length >= INVITE_MAX) {
      showToast({ message: t('最多邀请(*)人', INVITE_MAX) });
    } else {
      setInvited([...invited, userid]);
    }
  };
  return { invited, setInvited, toggle };
}

/** 邀请的人：横排头像，点头像移出（fixed 不能移出），末尾「添加」 */
export function InviteRow({ invited, fixed, userOf, colors, onToggle, onAdd }: {
  invited: number[];
  fixed?: number;
  userOf: (userid: number) => WebUser | undefined;
  colors: Colors;
  onToggle: (userid: number) => void;
  onAdd: () => void;
}) {
  return (
    <>
      <Text style={[typography.footnote, styles.label, { color: colors.text3 }]}>{`${t('邀请成员')} · ${invited.length}`}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.members} keyboardShouldPersistTaps="handled">
        {invited.map((userid) => {
          const user = userOf(userid);
          return (
            <Pressable
              key={userid}
              disabled={userid === fixed}
              onPress={() => onToggle(userid)}
              style={({ pressed: down }) => [styles.member, down && { opacity: pressed.iconOpacity }]}
            >
              <UserAvatar uri={user?.userimg} name={user?.nickname ?? ''} size={MEMBER_SIZE} />
              {userid !== fixed && (
                <View style={[styles.remove, { backgroundColor: colors.text3, borderColor: colors.surface }]}>
                  <Icon icon={X} color={colors.surface} size={10} />
                </View>
              )}
              <Text style={[typography.caption, styles.memberName, { color: colors.text2 }]} numberOfLines={1}>{user?.nickname ?? ''}</Text>
            </Pressable>
          );
        })}
        <Pressable onPress={onAdd} style={({ pressed: down }) => [styles.member, down && { opacity: pressed.iconOpacity }]}>
          <View style={[styles.add, { borderColor: colors.text4 }]}>
            <Icon icon={Plus} color={colors.text2} size={22} />
          </View>
          <Text style={[typography.caption, styles.memberName, { color: colors.text2 }]} numberOfLines={1}>{t('添加')}</Text>
        </Pressable>
      </ScrollView>
    </>
  );
}

export interface MeetingStart {
  name: string;
  /** 按频道 ID 加入时填的 ID */
  meetingId: string;
  userids: number[];
  tracks: ('audio' | 'video')[];
}

/**
 * 新会议 / 加入会议：主题、邀请成员、麦克风与摄像头，填好后直接进会议
 * 会话里（有 loadMembers）默认邀请会话里的人、从会话成员里选；不在会话里（通讯录等）默认邀请 invite，从全部用户里选
 * join 时只选麦克风与摄像头；byId 时（快捷菜单「加入会议」）先填会议频道 ID，会议链接带来的 ID 只显示不能改
 */
export function MeetingSheet({ join, userId, users, loadMembers, invite, colors, onStart, onClose }: {
  /** 加入会议：点会议消息时为会议主题，byId 为按频道 ID 加入（填 ID），meetingId 为链接带来的频道 ID（只读） */
  join?: { name: string } | { meetingId: string } | 'byId';
  userId: number;
  users: Record<number, WebUser>;
  loadMembers?: () => Promise<WebMember[]>;
  /** 没有 loadMembers 时默认邀请的人（含自己，信息在 users 里） */
  invite?: number[];
  colors: Colors;
  /** 进入会议后 resolve 再关闭；失败时 reject 错误 */
  onStart: (start: MeetingStart) => Promise<unknown>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [meetingId, setMeetingId] = useState(() => (typeof join === 'object' && 'meetingId' in join ? join.meetingId : ''));
  const { invited, setInvited, toggle: toggleInvite } = useInviteList(invite?.includes(userId) ? invite : [userId, ...(invite ?? [])], userId);
  // 从全部用户里选到的人（users 里没有）
  const [picked, setPicked] = useState<Record<number, WebUser>>({});
  const [members, setMembers] = useState<WebMember[] | null>(null);
  const [membersFailed, setMembersFailed] = useState(false);
  const [picking, setPicking] = useState(false);
  const [audio, setAudio] = useState(true);
  const [video, setVideo] = useState(false);
  const [starting, setStarting] = useState(false);

  // 默认邀请会话里的人（与网页一致），用户改过之后不再覆盖
  const touched = useRef(false);
  const loadRef = useRef(loadMembers);
  useEffect(() => {
    if (join || !loadRef.current) return;
    loadRef.current().then((list) => {
      const humans = list.filter((member) => !member.bot);
      setMembers(humans);
      if (!touched.current) setInvited([userId, ...humans.map((member) => member.userid).filter((id) => id !== userId)]);
    }).catch(() => setMembersFailed(true));
  }, [join, userId, setInvited]);

  const userOf = (userid: number): WebUser | undefined => users[userid] ?? picked[userid] ?? members?.find((member) => member.userid === userid);
  const toggle = (userid: number) => {
    touched.current = true;
    toggleInvite(userid);
  };

  const byId = join === 'byId';
  const start = (close: () => void) => {
    if (byId && !meetingId.trim()) {
      showToast({ message: t('请输入会议频道ID') });
      return;
    }
    setStarting(true);
    const tracks = [...(audio ? ['audio' as const] : []), ...(video ? ['video' as const] : [])];
    onStart({ name: name.trim(), meetingId: meetingId.trim(), userids: invited, tracks }).then(close, (error: unknown) => {
      showToast({ message: error instanceof Error ? error.message : String(error), type: 'error' });
      setStarting(false);
    });
  };

  if (picking && !loadMembers) {
    return (
      <UserPicker
        title={t('邀请成员')}
        initial={invited.flatMap((id) => {
          const user = id === userId ? undefined : userOf(id);
          return user ? [user] : [];
        })}
        max={INVITE_MAX - 1}
        humans
        colors={colors}
        onConfirm={(list) => {
          touched.current = true;
          setPicked((current) => ({ ...current, ...Object.fromEntries(list.map((user) => [user.userid, user])) }));
          setInvited([userId, ...list.map((user) => user.userid)]);
        }}
        onClose={() => setPicking(false)}
      />
    );
  }
  if (picking) {
    return (
      <MemberPicker
        members={members}
        failed={membersFailed}
        selected={invited}
        colors={colors}
        onToggle={toggle}
        onBack={() => setPicking(false)}
      />
    );
  }

  return (
    <BottomSheet
      title={t(join ? '加入会议' : '新会议')}
      onClose={onClose}
      right={({ close }) => (
        <Pressable disabled={starting} onPress={() => start(close)} hitSlop={8}>
          {starting
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Text style={[typography.callout, styles.action, { color: colors.primaryText }]}>{t(join ? '加入' : '开始')}</Text>}
        </Pressable>
      )}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {byId ? (
          <FilledInput
            style={styles.field}
            value={meetingId}
            onChangeText={setMeetingId}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t('会议频道ID')}
            returnKeyType="done"
          />
        ) : join && 'meetingId' in join ? (
          <View style={styles.linked}>
            <Text style={[typography.footnote, { color: colors.text3 }]}>{t('会议频道ID')}</Text>
            <Text style={[typography.title2, { color: colors.text }]} numberOfLines={1} selectable>{join.meetingId}</Text>
          </View>
        ) : join ? (
          <Text style={[typography.title2, styles.topic, { color: colors.text }]} numberOfLines={2}>{join.name}</Text>
        ) : (
          <>
            <FilledInput
              style={styles.field}
              value={name}
              onChangeText={setName}
              maxLength={NAME_MAX}
              placeholder={t('会议主题（选填）')}
              returnKeyType="done"
            />
            <InviteRow invited={invited} fixed={userId} userOf={userOf} colors={colors} onToggle={toggle} onAdd={() => setPicking(true)} />
          </>
        )}
        <View style={styles.devices}>
          <Device on={audio} icon={audio ? Mic : MicOff} label={t('麦克风')} colors={colors} onPress={() => setAudio(!audio)} />
          <Device on={video} icon={video ? Video : VideoOff} label={t('摄像头')} colors={colors} onPress={() => setVideo(!video)} />
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

/** 设备开关：开时主色底，关时灰底 */
function Device({ on, icon, label, colors, onPress }: { on: boolean; icon: LucideIcon; label: string; colors: Colors; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      style={({ pressed: down }) => [styles.device, { backgroundColor: on ? colors.primarySoft : colors.fill }, down && { opacity: pressed.iconOpacity }]}
    >
      <Icon icon={icon} color={on ? colors.primaryText : colors.text3} size={24} />
      <View>
        <Text style={[typography.callout, { color: colors.text }]}>{label}</Text>
        <Text style={[typography.caption, { color: on ? colors.primaryText : colors.text3 }]}>{t(on ? '已开启' : '已关闭')}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: spacing.lg, gap: spacing.md },
  action: { fontWeight: '600' },
  topic: { marginHorizontal: spacing.page, textAlign: 'center' },
  linked: { marginHorizontal: spacing.page, alignItems: 'center', gap: spacing.xs },
  field: { marginHorizontal: spacing.page },
  label: { marginHorizontal: spacing.page, marginTop: spacing.xs },
  members: { gap: spacing.md, paddingHorizontal: spacing.page },
  member: { width: MEMBER_SIZE + spacing.sm, alignItems: 'center', gap: spacing.xs },
  add: { width: MEMBER_SIZE, height: MEMBER_SIZE, borderRadius: MEMBER_SIZE / 2, borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  remove: { position: 'absolute', top: 0, right: 0, width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  memberName: { maxWidth: MEMBER_SIZE + spacing.sm },
  devices: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.page, marginTop: spacing.xs },
  device: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, height: 64, paddingHorizontal: spacing.lg, borderRadius: radius.card },
});
