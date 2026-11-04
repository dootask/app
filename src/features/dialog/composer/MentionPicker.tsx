import { AtSign, Bot, ClipboardList, FileText, ListTodo, SquareSlash, type LucideIcon } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { GroupAvatar, UserAvatar } from '../../../ui/Avatar';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { radius, spacing, typography, type Colors } from '../../../ui/tokens';
import type { WebMember, WebMentionItem, WebMentionSection } from '../message/types';
import type { MentionChar, PickerChar } from './compose';

export const MENTION_TEXTS = [
  '所有人', '群内成员', '快捷菜单', '机器人命令', '提及', '任务', '文件', '工作报告',
  '我的机器人', '新建机器人', '帮助指令', 'API接口文档', '机器人信息', '设置名称', '删除机器人', '机器人Token', '更新Token', '设置保留消息时间', '设置Webhook', '对话列表',
] as const;

const ROW = 52;
const LABEL = 32;
const MAX_ROWS = 4.5;
/** 边打字边搜，停下来才发请求 */
const SEARCH_DELAY = 250;
const ICONS: Partial<Record<PickerChar, LucideIcon>> = { '#': ListTodo, '~': FileText, '%': ClipboardList, '/': SquareSlash };
/** / 菜单里换成另一种候选的项，图标同那种候选 */
const SLASH_ICONS: Record<string, LucideIcon> = { '@': AtSign, '#': ListTodo, '~': FileText, '%': ClipboardList };

/** 机器人命令只在 / 写在内容开头、内容不长时出（与网页一致） */
export const BOT_COMMAND_MAX_TEXT = 100;

/** / 菜单：换成另一种候选（tip 为符号），或填入机器人命令（tip 为命令） */
const SLASH_PICKERS: { label: string; tip: MentionChar }[] = [
  { label: '提及', tip: '@' }, { label: '任务', tip: '#' }, { label: '文件', tip: '~' }, { label: '工作报告', tip: '%' },
];
const MANAGER_COMMANDS = [{ label: '我的机器人', tip: '/list' }, { label: '新建机器人', tip: '/newbot' }];
const BOT_COMMANDS = [
  { label: '帮助指令', tip: '/help' }, { label: 'API接口文档', tip: '/api' }, { label: '机器人信息', tip: '/info' },
  { label: '设置名称', tip: '/setname' }, { label: '删除机器人', tip: '/deletebot' }, { label: '机器人Token', tip: '/token' },
  { label: '更新Token', tip: '/revoke' }, { label: '设置保留消息时间', tip: '/clearday' }, { label: '设置Webhook', tip: '/webhook' },
  { label: '对话列表', tip: '/dialog' },
];

/**
 * / 菜单的候选（与网页一致）：提及、任务、文件、工作报告；机器人会话里 / 在行首时再加机器人命令
 * 按名称或命令过滤；项的 tip 为选中后要换成的符号或命令
 */
export function slashSections({ keyword, chars, botCommands }: {
  keyword: string; chars: readonly PickerChar[]; botCommands: 'manager' | 'own' | null;
}): WebMentionSection[] {
  const lower = keyword.toLowerCase();
  const toItems = (list: { label: string; tip: string }[]) => list
    .map((item, index) => ({ id: index, name: t(item.label), tip: item.tip }))
    .filter((item) => !lower || item.name.toLowerCase().includes(lower) || item.tip.toLowerCase().includes(lower));
  const pickers = toItems(SLASH_PICKERS.filter((item) => chars.includes(item.tip)));
  const commands = botCommands ? toItems([...(botCommands === 'manager' ? MANAGER_COMMANDS : []), ...BOT_COMMANDS]) : [];
  const sections: WebMentionSection[] = [];
  if (pickers.length > 0) sections.push({ label: commands.length > 0 ? t('快捷菜单') : '', items: pickers });
  if (commands.length > 0) sections.push({ label: t('机器人命令'), items: commands });
  return sections;
}

/** / 菜单选中项要换掉「/关键词」的文字：另一种候选换成它的符号（接着弹它的候选），命令填入命令加空格 */
export function slashReplacement(item: WebMentionItem) {
  return item.tip && item.tip.length === 1 ? item.tip : `${item.tip ?? ''} `;
}

/** 在线的人在前，机器人在最后 */
function memberRank(member: WebMember) {
  if (member.bot) return 2;
  return member.online ? 0 : 1;
}

/**
 * 输入栏候选：@ 的群内成员在本地过滤，群外成员和 # ~ % 由网页按关键词取
 */
export function useMentionSections({ query, userId, loadMembers, mentionSource }: {
  query: { char: MentionChar; query: string } | null;
  userId: number;
  loadMembers: () => Promise<WebMember[]>;
  mentionSource: (char: string, query: string, exclude: number[]) => Promise<WebMentionSection[]>;
}): { sections: WebMentionSection[]; loading: boolean } {
  const char = query?.char;
  const keyword = query?.query ?? '';
  const [members, setMembers] = useState<WebMember[] | null>(null);
  const [remote, setRemote] = useState<{ char: MentionChar; keyword: string; sections: WebMentionSection[] } | null>(null);

  const wantMembers = char === '@' && !members;
  useEffect(() => {
    if (!wantMembers) return;
    loadMembers().then(setMembers).catch(() => setMembers([]));
  }, [wantMembers, loadMembers]);

  const ready = char === '@' ? !!members : !!char;
  useEffect(() => {
    if (!ready || !char) return;
    let stale = false;
    const done = (sections: WebMentionSection[]) => !stale && setRemote({ char, keyword, sections });
    // 刚弹出（还没输入关键词）时立刻取，边打字边搜时停下来才取
    const timer = setTimeout(() => {
      mentionSource(char, keyword, (members ?? []).map((m) => m.userid)).then(done, () => done([]));
    }, keyword ? SEARCH_DELAY : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [ready, char, keyword, members, mentionSource]);

  return useMemo(() => {
    if (!char) return { sections: [], loading: false };
    // 换了符号时上一种的结果不能用；同一符号换关键词时先留着旧结果，取回再换，列表不闪空
    const fetched = remote?.char === char ? remote.sections : [];
    const loading = !ready || remote?.char !== char || remote.keyword !== keyword;
    if (char !== '@') return { sections: fetched, loading };
    if (!members) return { sections: [], loading };
    const lower = keyword.toLowerCase();
    const others = members.filter((m) => m.userid !== userId);
    const items: WebMentionItem[] = others
      .filter((m) => !lower || m.nickname.toLowerCase().includes(lower) || m.key.includes(lower))
      .sort((a, b) => memberRank(a) - memberRank(b))
      .map((m) => ({ id: m.userid, name: m.nickname, userimg: m.userimg, online: m.online, bot: m.bot }));
    const sections: WebMentionSection[] = [];
    const everyone = t('所有人');
    if (others.length > 1 && (!lower || everyone.toLowerCase().includes(lower))) sections.push({ label: '', items: [{ id: 0, name: everyone }] });
    if (items.length > 0) sections.push({ label: fetched.length > 0 ? t('群内成员') : '', items });
    return { sections: [...sections, ...fetched], loading };
  }, [char, keyword, members, ready, remote, userId]);
}

type Row = { label: string } | { item: WebMentionItem };

/** 候选列表：紧贴输入栏上方的浮动卡片 */
export function MentionPicker({ sections, loading, char, colors, onPick }: {
  sections: WebMentionSection[]; loading?: boolean; char: PickerChar; colors: Colors; onPick: (char: PickerChar, item: WebMentionItem) => void;
}) {
  const rows = useMemo(() => sections.flatMap<Row>(({ label, items }) => [
    ...(label ? [{ label }] : []),
    ...items.map((item) => ({ item })),
  ]), [sections]);
  return (
    <Animated.View
      entering={FadeIn.duration(120)}
      exiting={FadeOut.duration(100)}
      style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.separator }]}
    >
      {/* 裁切放在里层：iOS 上 overflow: hidden 会连阴影一起裁掉，卡片放在同色背景上（全屏编辑）就看不出边界 */}
      <View style={styles.clip}>
        <FlatList
          data={rows}
          keyExtractor={(row) => ('item' in row ? `i${row.item.id}${row.item.tip ?? ''}` : `l${row.label}`)}
          keyboardShouldPersistTaps="always"
          ListFooterComponent={loading ? <ActivityIndicator style={rows.length > 0 ? styles.moreLoading : styles.loading} color={colors.text3} /> : undefined}
          renderItem={({ item: row }) => ('item' in row
            ? <CandidateRow item={row.item} char={char} colors={colors} onPress={() => onPick(char, row.item)} />
            : <Text style={[typography.footnote, styles.label, { color: colors.text3 }]} numberOfLines={1}>{row.label}</Text>)}
        />
      </View>
    </Animated.View>
  );
}

function CandidateRow({ item, char, colors, onPress }: { item: WebMentionItem; char: PickerChar; colors: Colors; onPress: () => void }) {
  const icon = (char === '/' && item.tip && SLASH_ICONS[item.tip]) || ICONS[char];
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
      {icon
        ? <Icon icon={icon} color={colors.text2} size={22} />
        : (
          <View>
            {item.id === 0
              ? <GroupAvatar groupType="" size={32} />
              : <UserAvatar userid={item.id} uri={item.userimg || undefined} name={item.name} bot={item.bot} size={32} />}
            {!!item.online && !item.bot && <View style={[styles.online, { backgroundColor: colors.online, borderColor: colors.surface }]} />}
          </View>
        )}
      <Text style={[typography.callout, styles.name, { color: colors.text }]} numberOfLines={1}>{item.name}</Text>
      {!!item.bot && <Icon icon={Bot} color={colors.text3} size={16} />}
      {!!item.tip && <Text style={[typography.footnote, { color: colors.text3 }]}>{item.tip}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: spacing.sm, marginBottom: spacing.sm, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 2 }, elevation: 6,
  },
  clip: { maxHeight: ROW * MAX_ROWS, borderRadius: radius.card, overflow: 'hidden' },
  label: { height: LABEL, lineHeight: LABEL, paddingHorizontal: spacing.lg },
  row: { height: ROW, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  name: { flex: 1 },
  loading: { height: ROW },
  moreLoading: { height: LABEL },
  online: { position: 'absolute', right: -1, bottom: -1, width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
});
