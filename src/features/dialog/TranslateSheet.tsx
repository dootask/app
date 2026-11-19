import { Check, EyeOff, RefreshCw, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '../../ui/BottomSheet';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { GroupBand } from '../../ui/List';
import { spacing, typography, type Colors } from '../../ui/tokens';

export const TRANSLATE_TEXTS = ['翻译', '重新翻译', '隐藏翻译'] as const;

export interface TranslateLanguages {
  languages: { value: string; label: string }[];
  active: string;
}

/**
 * 选翻译语言：点译文的语言标签时换目标语言（之后翻译都用它）、重新翻译、隐藏翻译；语音转文字时只选语言（不给后两项）
 */
export function TranslateSheet({ loadLanguages, colors, onPick, onRetranslate, onHide, onClose }: {
  loadLanguages: () => Promise<TranslateLanguages>;
  colors: Colors;
  onPick: (language: string) => void;
  onRetranslate?: () => void;
  onHide?: () => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<TranslateLanguages | null>(null);
  useEffect(() => {
    loadLanguages().then(setData).catch(() => setData({ languages: [], active: '' }));
  }, [loadLanguages]);

  return (
    <BottomSheet title={t('翻译')} onClose={onClose} list>
      {({ close, bottom }) => {
        const run = (action: () => void) => () => {
          close();
          action();
        };
        return (
          <ScrollView contentContainerStyle={[styles.body, { paddingBottom: spacing.md + bottom }]}>
            {data ? data.languages.length > 0 && (
              <View>
                {data.languages.map(({ value, label }) => (
                  <Row
                    key={value}
                    label={label}
                    colors={colors}
                    trailing={value === data.active ? <Icon icon={Check} color={colors.primary} size={20} /> : null}
                    onPress={run(() => value !== data.active && onPick(value))}
                  />
                ))}
              </View>
            ) : <ActivityIndicator style={styles.loading} color={colors.text3} />}
            {(onRetranslate || onHide) && (
              <>
                {!(data && data.languages.length === 0) && <GroupBand colors={colors} />}
                <View>
                  {onRetranslate && <Row icon={RefreshCw} label={t('重新翻译')} colors={colors} onPress={run(onRetranslate)} />}
                  {onHide && <Row icon={EyeOff} label={t('隐藏翻译')} colors={colors} onPress={run(onHide)} />}
                </View>
              </>
            )}
          </ScrollView>
        );
      }}
    </BottomSheet>
  );
}

function Row({ icon, label, trailing, colors, onPress }: {
  icon?: LucideIcon; label: string; trailing?: React.ReactNode; colors: Colors; onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
      {icon && <Icon icon={icon} color={colors.text2} size={20} />}
      <Text style={[typography.body, styles.label, { color: colors.text }]} numberOfLines={1}>{label}</Text>
      {trailing}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.lg },
  label: { flex: 1 },
  loading: { paddingVertical: spacing.xxl },
});
