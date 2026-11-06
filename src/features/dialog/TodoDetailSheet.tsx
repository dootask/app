import { AlarmClockPlus, ChevronLeft } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { showDialog } from '../../ui/Dialog';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { type Colors, pressed, spacing, typography } from '../../ui/tokens';
import { RemindTime, TODO_MORPH, TodoDoneButton, UserListSheet, useTodoDone } from './bars';
import type { TodoUser, WebMember } from './message/types';
import { formatDay, formatTime } from './parts';
import { customOf, MemberPicker, RemindOptions, remindOf, remindValue } from './TodoSetSheet';

export const TODO_DETAIL_TEXTS = [
  '待办详情', '待办', '完成', '编辑', '提醒时间', '确定', '取消提醒', '仅取消提醒时间', '同时取消该成员的待办', '确定取消该成员的待办吗？', '取消', '选择成员',
] as const;

type Step = { kind: 'list' } | { kind: 'members' } | { kind: 'remind'; user: TodoUser };

/**
 * 待办详情：待办 / 完成两组名单。点未完成的人改提醒时间，右上「编辑」增删待办的人（不动已有提醒）；自己那一条可直接打钩完成
 */
export function TodoDetailSheet({ counts, userid: me, load, loadMembers, language, colors, onDone, onRemind, onMembers, onClose }: {
  /** 消息上已知的未完成、已完成人数（先按它画骨架） */
  counts: [number, number];
  /** 当前用户 */
  userid: number;
  load: () => Promise<{ undone: TodoUser[]; done: TodoUser[] }>;
  loadMembers: () => Promise<WebMember[]>;
  /** 网页的当前语言（日历用） */
  language: string;
  colors: Colors;
  /** 完成自己的待办；自己没有未完成的待办时为空 */
  onDone?: () => Promise<unknown>;
  /** 设置或取消（remind 为空）提醒，resolve 新的提醒时间；失败由调用方提示 */
  onRemind: (userid: number, remind: string) => Promise<number>;
  /** 提交新的待办成员；失败由调用方提示 */
  onMembers: (userids: number[]) => Promise<unknown>;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>({ kind: 'list' });
  // 名单回来后留着：从改提醒、编辑成员回到名单时不再等加载
  const [lists, setLists] = useState<TodoUser[][] | null>(null);
  const [estimate, setEstimate] = useState<number[]>(counts);
  // 完成后自己挪到「完成」组，时间记为现在
  const todoDone = useTodoDone(() => (onDone ? onDone() : Promise.resolve()).then(() => {
    const now = Math.floor(Date.now() / 1000);
    setLists((current) => current && [
      current[0].filter((item) => item.userid !== me),
      [...current[0].filter((item) => item.userid === me).map((item) => ({ ...item, time: now })), ...current[1]],
    ]);
    setEstimate(([undone, done]) => [undone - 1, done + 1]);
  }));

  const loadLists = () => (lists ? Promise.resolve(lists) : load().then(({ undone, done }) => {
    const result = [undone, done];
    setLists(result);
    return result;
  }));
  const back = () => setStep({ kind: 'list' });

  if (step.kind === 'members') {
    return (
      <MembersEdit
        current={lists ?? [[], []]}
        loadMembers={loadMembers}
        colors={colors}
        onBack={back}
        onSubmit={(userids, done) => onMembers(userids).then(() => {
          setLists(null);
          setEstimate([userids.length - done, done]);
          back();
        })}
      />
    );
  }

  if (step.kind === 'remind') {
    const { user } = step;
    return (
      <RemindEdit
        at={user.time}
        language={language}
        colors={colors}
        onBack={back}
        onSubmit={(remind) => onRemind(user.userid, remind).then((time) => {
          setLists((current) => current && [current[0].map((item) => (item.userid === user.userid ? { ...item, time } : item)), current[1]]);
          back();
        })}
        onRemove={() => {
          const rest = (lists ?? []).flat().filter((item) => item.userid !== user.userid).map((item) => item.userid);
          return onMembers(rest).then(() => {
            // 最后一个人也取消了，消息不再是待办
            if (rest.length === 0) return onClose();
            setLists((current) => current && [current[0].filter((item) => item.userid !== user.userid), current[1]]);
            setEstimate(([undone, done]) => [undone - 1, done]);
            back();
          });
        }}
      />
    );
  }

  return (
    <UserListSheet<TodoUser>
      title={t('待办详情')}
      groups={[{ label: t('待办'), count: estimate[0] }, { label: t('完成'), count: estimate[1], inert: true }]}
      load={loadLists}
      lists={lists}
      colors={colors}
      right={(
        <Pressable disabled={!lists} onPress={() => setStep({ kind: 'members' })} hitSlop={8}>
          <Text style={[typography.callout, styles.action, { color: lists ? colors.primaryText : colors.text4 }]}>{t('编辑')}</Text>
        </Pressable>
      )}
      trailing={(user, group) => (group === 0
        ? (
          <View style={styles.trailing}>
            {/* 打钩变「完成」变宽时，时间跟着平移让位 */}
            <Animated.View layout={TODO_MORPH}>
              {user.time > 0 ? <RemindTime at={user.time} colors={colors} /> : <Icon icon={AlarmClockPlus} color={colors.text3} size={18} />}
            </Animated.View>
            {user.userid === me && !!onDone && (
              <TodoDoneButton state={todoDone.state(me)} colors={colors} onArm={() => todoDone.arm(me)} onConfirm={() => todoDone.confirm(me)} />
            )}
          </View>
        )
        : user.time > 0 && <Text style={[typography.footnote, { color: colors.text3 }]}>{`${formatDay(user.time)} ${formatTime(user.time)}`}</Text>
      )}
      onPressUser={(user) => setStep({ kind: 'remind', user })}
      onClose={onClose}
    />
  );
}

function BackButton({ colors, onPress }: { colors: Colors; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} style={({ pressed: down }) => down && styles.pressed}>
      <Icon icon={ChevronLeft} color={colors.text2} size={24} />
    </Pressable>
  );
}

function SubmitButton({ disabled, busy, colors, onPress }: { disabled: boolean; busy: boolean; colors: Colors; onPress: () => void }) {
  return (
    <Pressable disabled={disabled || busy} onPress={onPress} hitSlop={8}>
      {busy
        ? <ActivityIndicator size="small" color={colors.primary} />
        : <Text style={[typography.callout, styles.action, { color: disabled ? colors.text4 : colors.primaryText }]}>{t('确定')}</Text>}
    </Pressable>
  );
}

/**
 * 改某人的提醒时间：已有提醒正好是预设就选中预设，否则单独列一项选中它。「取消提醒」没设时间时移出待办，设了时间时选只取消时间还是一并移出
 */
function RemindEdit({ at, language, colors, onBack, onSubmit, onRemove }: {
  at: number; language: string; colors: Colors; onBack: () => void;
  onSubmit: (remind: string) => Promise<unknown>;
  /** 把这个人移出待办 */
  onRemove: () => Promise<unknown>;
}) {
  const [remind, setRemind] = useState(() => remindOf(at));
  // 已有时间对不上预设时单独列出来
  const [current] = useState(() => (remind === 'current' ? at : 0));
  const [custom, setCustom] = useState(() => customOf(at));
  const [busy, setBusy] = useState(false);

  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    action().catch(() => setBusy(false));
  };
  const submit = (value: string) => run(() => onSubmit(value));
  const cancel = () => showDialog({ title: t('取消提醒'), message: at > 0 ? undefined : t('确定取消该成员的待办吗？'), buttons: [
    { text: t('取消'), style: 'cancel' },
    ...(at > 0 ? [{ text: t('仅取消提醒时间'), onPress: () => submit('') }] : []),
    { text: t(at > 0 ? '同时取消该成员的待办' : '确定'), style: 'destructive' as const, onPress: () => run(onRemove) },
  ] });

  return (
    <BottomSheet
      title={t('提醒时间')}
      onClose={onBack}
      left={<BackButton colors={colors} onPress={onBack} />}
      right={<SubmitButton disabled={false} busy={busy} colors={colors} onPress={() => submit(remindValue(remind, custom, current))} />}
    >
      <ScrollView contentContainerStyle={styles.body}>
        <RemindOptions remind={remind} custom={custom} current={current} withNone={false} language={language} colors={colors} onRemind={setRemind} onCustom={setCustom} />
        <Pressable
          disabled={busy}
          onPress={cancel}
          style={({ pressed: down }) => [styles.cancel, down && { backgroundColor: colors.fillPressed }]}
        >
          <Text style={[typography.body, { color: colors.danger }]}>{t('取消提醒')}</Text>
        </Pressable>
      </ScrollView>
    </BottomSheet>
  );
}

/**
 * 编辑待办成员：勾着现有的人，增删后提交；已完成的人仍保留完成状态
 */
function MembersEdit({ current, loadMembers, colors, onBack, onSubmit }: {
  current: TodoUser[][]; loadMembers: () => Promise<WebMember[]>; colors: Colors;
  onBack: () => void;
  /** done：提交后仍在名单里的已完成人数 */
  onSubmit: (userids: number[], done: number) => Promise<unknown>;
}) {
  const [selected, setSelected] = useState(() => current.flat().map((user) => user.userid));
  const [members, setMembers] = useState<WebMember[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const loadRef = useRef(loadMembers);

  useEffect(() => {
    loadRef.current().then((list) => setMembers(list.filter((member) => !member.bot))).catch(() => setFailed(true));
  }, []);

  const toggle = (userid: number) => setSelected((list) => (list.includes(userid) ? list.filter((id) => id !== userid) : [...list, userid]));
  const submit = () => {
    setBusy(true);
    const done = current[1].filter((user) => selected.includes(user.userid)).length;
    onSubmit(selected, done).catch(() => setBusy(false));
  };

  return (
    <MemberPicker
      members={members}
      failed={failed}
      selected={selected}
      colors={colors}
      right={<SubmitButton disabled={selected.length === 0} busy={busy} colors={colors} onPress={submit} />}
      onToggle={toggle}
      onBack={onBack}
    />
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: spacing.md, gap: spacing.md },
  action: { fontWeight: '600' },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pressed: { opacity: pressed.iconOpacity },
  cancel: { alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingHorizontal: spacing.page },
});
