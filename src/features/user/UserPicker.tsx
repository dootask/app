import { Check, ChevronLeft, Search } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { UserAvatar } from '../../ui/Avatar';
import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { type Colors, inputTypography, pressed, radius, spacing, typography } from '../../ui/tokens';
import { dialogInfoApi, type Candidate } from '../dialog/info/api';

export const USER_PICKER_TEXTS = ['选择成员', '完成', '搜索', '暂无', '加载失败', '机器人'] as const;

const SEARCH_DELAY = 300;

/**
 * 从全部用户里选人：没有关键词时为最近的单聊对象，有关键词时搜全部用户；humans 时不列机器人
 */
export function UserPicker({ selected, humans, colors, onToggle, onBack }: {
  selected: number[]; humans?: boolean; colors: Colors; onToggle: (user: Candidate) => void; onBack: () => void;
}) {
  const [key, setKey] = useState('');
  const [list, setList] = useState<Candidate[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      dialogInfoApi.candidates(key).then((data) => {
        if (stale) return;
        setList(humans ? data.filter((user) => !user.bot) : data);
        setFailed(false);
      }).catch(() => !stale && setFailed(true));
    }, key ? SEARCH_DELAY : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key, humans]);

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
              const on = selected.includes(item.userid);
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
  action: { fontWeight: '600' },
  pickBody: { flex: 1, gap: spacing.sm },
  search: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 36, marginHorizontal: spacing.page, paddingHorizontal: spacing.md, borderRadius: radius.block },
  searchInput: { flex: 1, paddingVertical: 0 },
  placeholder: { marginTop: spacing.xxl, textAlign: 'center' },
  pickList: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.page, paddingVertical: spacing.sm },
  name: { flex: 1 },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
