import { Bot, ClipboardList, FileText, ListTodo, type LucideIcon } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { Avatar, userAvatarColor } from '../../../ui/Avatar';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { avatarColors, radius, spacing, typography, type Colors } from '../../../ui/tokens';
import type { WebMember, WebMentionItem, WebMentionSection } from '../message/types';
import type { MentionChar } from './compose';

export const MENTION_TEXTS = ['所有人', '群内成员'] as const;

const ROW = 52;
const LABEL = 32;
const MAX_ROWS = 4.5;
/** 边打字边搜，停下来才发请求 */
const SEARCH_DELAY = 250;
const ICONS: Partial<Record<MentionChar, LucideIcon>> = { '#': ListTodo, '~': FileText, '%': ClipboardList };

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
}): WebMentionSection[] {
  const char = query?.char;
  const keyword = query?.query ?? '';
  const [members, setMembers] = useState<WebMember[] | null>(null);
  const [remote, setRemote] = useState<{ char: MentionChar; sections: WebMentionSection[] } | null>(null);

  const wantMembers = char === '@' && !members;
  useEffect(() => {
    if (!wantMembers) return;
    loadMembers().then(setMembers).catch(() => {});
  }, [wantMembers, loadMembers]);

  const ready = char === '@' ? !!members : !!char;
  useEffect(() => {
    if (!ready || !char) return;
    let stale = false;
    const timer = setTimeout(() => {
      mentionSource(char, keyword, (members ?? []).map((m) => m.userid))
        .then((sections) => !stale && setRemote({ char, sections }))
        .catch(() => {});
    }, SEARCH_DELAY);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [ready, char, keyword, members, mentionSource]);

  return useMemo(() => {
    if (!char) return [];
    const fetched = remote?.char === char ? remote.sections : [];
    if (char !== '@') return fetched;
    if (!members) return [];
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
    return [...sections, ...fetched];
  }, [char, keyword, members, remote, userId]);
}

type Row = { label: string } | { item: WebMentionItem };

/** 候选列表：紧贴输入栏上方的浮动卡片 */
export function MentionPicker({ sections, char, colors, onPick }: {
  sections: WebMentionSection[]; char: MentionChar; colors: Colors; onPick: (char: MentionChar, item: WebMentionItem) => void;
}) {
  const rows = useMemo(() => sections.flatMap<Row>(({ label, items }) => [
    ...(label ? [{ label }] : []),
    ...items.map((item) => ({ item })),
  ]), [sections]);
  return (
    <Animated.View
      entering={FadeIn.duration(120)}
      exiting={FadeOut.duration(100)}
      style={[styles.card, { backgroundColor: colors.surface, maxHeight: ROW * MAX_ROWS }]}
    >
      <FlatList
        data={rows}
        keyExtractor={(row) => ('item' in row ? `i${row.item.id}` : `l${row.label}`)}
        keyboardShouldPersistTaps="always"
        renderItem={({ item: row }) => ('item' in row
          ? <CandidateRow item={row.item} char={char} colors={colors} onPress={() => onPick(char, row.item)} />
          : <Text style={[typography.footnote, styles.label, { color: colors.text3 }]} numberOfLines={1}>{row.label}</Text>)}
      />
    </Animated.View>
  );
}

function CandidateRow({ item, char, colors, onPress }: { item: WebMentionItem; char: MentionChar; colors: Colors; onPress: () => void }) {
  const icon = ICONS[char];
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
      {icon
        ? <Icon icon={icon} color={colors.text2} size={22} />
        : (
          <View>
            <Avatar
              key={item.userimg}
              uri={item.userimg || undefined}
              name={item.name}
              color={item.id === 0 ? avatarColors.group.department : item.bot ? avatarColors.bot : userAvatarColor(item.id)}
              size={32}
            />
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
    marginHorizontal: spacing.sm, marginBottom: spacing.sm, borderRadius: radius.card, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 2 }, elevation: 6,
  },
  label: { height: LABEL, lineHeight: LABEL, paddingHorizontal: spacing.lg },
  row: { height: ROW, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  name: { flex: 1 },
  online: { position: 'absolute', right: -1, bottom: -1, width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
});
