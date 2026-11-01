import type { LucideIcon } from 'lucide-react-native';
import { Camera, FolderOpen, Images } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useChat } from '../../../../packages/chat-ui/src';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { radius, spacing, typography, type Colors } from '../../../ui/tokens';
import type { ChatStyles } from '../parts';

export const MORE_TEXTS = ['相册', '拍摄', '文件'] as const;

export type MoreSource = 'library' | 'camera' | 'file';

const ITEMS: { key: MoreSource; label: (typeof MORE_TEXTS)[number]; icon: LucideIcon }[] = [
  { key: 'library', label: '相册', icon: Images },
  { key: 'camera', label: '拍摄', icon: Camera },
  { key: 'file', label: '文件', icon: FolderOpen },
];

/** 加号面板：选一项先收起面板再执行 */
export function MorePanel({ colors, styles, onPick }: { colors: Colors; styles: ChatStyles; onPick: (source: MoreSource) => void }) {
  const { closePanel } = useChat();
  return (
    <View style={[styles.panel, panelStyles.grid]}>
      {ITEMS.map((item) => (
        <Pressable
          key={item.key}
          style={panelStyles.cell}
          onPress={() => {
            closePanel();
            onPick(item.key);
          }}
        >
          {({ pressed: down }) => (
            <>
              <View style={[panelStyles.tile, { backgroundColor: down ? colors.fillPressed : colors.fill }]}>
                <Icon icon={item.icon} color={colors.text} size={26} />
              </View>
              <Text style={[typography.caption, { color: colors.text2 }]} numberOfLines={1}>{t(item.label)}</Text>
            </>
          )}
        </Pressable>
      ))}
    </View>
  );
}

const panelStyles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: spacing.sm, paddingTop: spacing.xl },
  cell: { width: '25%', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xl },
  tile: { width: 60, height: 60, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center' },
});
