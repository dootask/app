import type { LucideIcon } from 'lucide-react-native';
import { Check, Eye, ShieldCheck, Zap } from 'lucide-react-native';
import { Fragment, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { BottomSheet } from '../../ui/BottomSheet';
import { confirmDialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { pushLayer, removeLayer } from '../../ui/ModalStack';
import { radius, spacing, typography, useColors, type Colors } from '../../ui/tokens';

/** 权限模式：只读、自动（删除、代发消息、改其他应用数据前先问）、完全允许（都不问） */
export type AiMode = 'ro' | 'auto' | 'full';

const MODES: readonly AiMode[] = ['ro', 'auto', 'full'];

export const MODEL_MODE_TEXTS = [
  '模型', '权限', '只读', '自动', '完全允许', '员工操作前要不要先问你', '管理员设置了最高到「(*)」',
  '只查询，不改动任何内容，要做的事写成建议给你',
  '可以直接建任务、改字段、写汇报；删除、代你发消息、改其他应用的数据前先问你',
  '所有操作直接执行，包括删除和代你发消息，不再询问',
  '切换到「完全允许」？', '切换后，(*)做下面这些事都不再问你：', '删除任务、文件、项目等内容', '以你的名义给别人发消息', '修改其他应用里的数据',
  '它仍然只能做你自己有权限做的事。之后可以随时切回来。', '切换',
] as const;

/** 面板最高占屏幕的比例（同 ActionSheet） */
const MAX_HEIGHT_RATIO = 0.7;

const ICONS: Record<AiMode, LucideIcon> = { ro: Eye, auto: ShieldCheck, full: Zap };

export function aiModeName(mode: AiMode): string {
  return { ro: t('只读'), auto: t('自动'), full: t('完全允许') }[mode];
}

/** 模式文字颜色：自动是常态用灰，只读蓝、完全允许橙 */
export function aiModeColor(mode: AiMode, colors: Colors): string {
  return { ro: colors.link, auto: colors.text3, full: colors.warningText }[mode];
}

function modeDesc(mode: AiMode): string {
  return {
    ro: t('只查询，不改动任何内容，要做的事写成建议给你'),
    auto: t('可以直接建任务、改字段、写汇报；删除、代你发消息、改其他应用的数据前先问你'),
    full: t('所有操作直接执行，包括删除和代你发消息，不再询问'),
  }[mode];
}

function modeTile(mode: AiMode, colors: Colors): { backgroundColor: string; color: string } {
  return {
    ro: { backgroundColor: colors.linkSoft, color: colors.link },
    auto: { backgroundColor: colors.primarySoft, color: colors.primaryText },
    full: { backgroundColor: colors.warningSoft, color: colors.warningText },
  }[mode];
}

export interface ModelModeOptions {
  /** 来源名作组标题 */
  groups: { label: string; options: { id: string; label: string }[] }[];
  model: string;
  onModel: (id: string) => void;
  /** 权限：当前模式和能选的（不超过管理员设的最高允许）；没有时只列模型、不显示分段 */
  mode?: { current: AiMode; options: AiMode[] };
  onMode?: (mode: AiMode) => void;
  /** 员工名，确认完全允许时用 */
  name: string;
}

export function isAiMode(value: unknown): value is AiMode {
  return MODES.includes(value as AiMode);
}

/**
 * AI 员工私聊的「模型 | 权限」底部面板（原生会话页标题下的副标题、AI 助手页的模型胶囊共用；网页见 ModelModePanel.vue）
 * - 顶部分段默认「模型」；选中一项先收起，收起后执行
 * - 切到完全允许前先确认；管理员没放开到完全允许时，权限页底部写明最高到哪一档
 */
export function showModelModeSheet(options: ModelModeOptions) {
  pushLayer((key) => <ModelModeSheet layerKey={key} options={options} />);
}

function ModelModeSheet({ layerKey, options }: { layerKey: number; options: ModelModeOptions }) {
  useTranslations(MODEL_MODE_TEXTS);
  const colors = useColors();
  const { height: screenHeight } = useWindowDimensions();
  const [tab, setTab] = useState<'model' | 'mode'>('model');
  const pending = useRef<(() => void) | undefined>(undefined);
  const { mode } = options;
  const cap = mode?.options[mode.options.length - 1];

  const onClose = () => {
    removeLayer(layerKey);
    pending.current?.();
  };

  const pickMode = (value: AiMode) => {
    if (!mode || value === mode.current) return;
    if (value !== 'full') {
      options.onMode?.(value);
      return;
    }
    confirmDialog({
      title: t('切换到「完全允许」？'),
      message: [
        t('切换后，(*)做下面这些事都不再问你：', options.name),
        `· ${t('删除任务、文件、项目等内容')}`,
        `· ${t('以你的名义给别人发消息')}`,
        `· ${t('修改其他应用里的数据')}`,
        t('它仍然只能做你自己有权限做的事。之后可以随时切回来。'),
      ].join('<br>'),
      okText: t('切换'),
      okStyle: 'warning',
    }).then(() => options.onMode?.(value), () => {});
  };

  return (
    <BottomSheet onClose={onClose}>
      {(control) => {
        const select = (action: () => void) => {
          pending.current = action;
          control.close();
        };
        return (
          <View style={[styles.body, { maxHeight: screenHeight * MAX_HEIGHT_RATIO, paddingTop: control.top }]}>
            {mode && (
              <View style={[styles.segments, { backgroundColor: colors.fill }]}>
                {(['model', 'mode'] as const).map((key) => (
                  <Pressable key={key} onPress={() => setTab(key)} style={[styles.segment, tab === key && { backgroundColor: colors.segmentActive }]}>
                    <Text style={[typography.subhead, { color: tab === key ? colors.text : colors.text3 }, tab === key && styles.segmentOn]}>
                      {key === 'model' ? t('模型') : t('权限')}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
              {tab === 'model' || !mode ? options.groups.map((group) => (
                <Fragment key={group.label}>
                  <Text style={[styles.groupTitle, { color: colors.text3 }]} numberOfLines={1}>{group.label}</Text>
                  {group.options.map((option) => (
                    <Pressable
                      key={option.id}
                      onPress={() => select(() => {
                        if (option.id !== options.model) options.onModel(option.id);
                      })}
                      style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
                    >
                      <Text style={[typography.body, styles.label, { color: colors.text }]} numberOfLines={1}>{option.label}</Text>
                      {option.id === options.model && <Icon icon={Check} color={colors.primaryText} size={20} />}
                    </Pressable>
                  ))}
                </Fragment>
              )) : (
                <>
                  <Text style={[styles.groupTitle, { color: colors.text3 }]}>{t('员工操作前要不要先问你')}</Text>
                  {MODES.filter((value) => mode.options.includes(value)).map((value) => {
                    const tile = modeTile(value, colors);
                    return (
                      <Pressable
                        key={value}
                        onPress={() => select(() => pickMode(value))}
                        style={({ pressed: down }) => [styles.row, styles.modeRow, down && { backgroundColor: colors.fillPressed }]}
                      >
                        <View style={[styles.tile, { backgroundColor: tile.backgroundColor }]}>
                          <Icon icon={ICONS[value]} color={tile.color} size={18} />
                        </View>
                        <View style={styles.label}>
                          <Text style={[typography.body, styles.modeName, { color: colors.text }]}>{aiModeName(value)}</Text>
                          <Text style={[typography.footnote, { color: colors.text3 }]}>{modeDesc(value)}</Text>
                        </View>
                        {value === mode.current && <Icon icon={Check} color={colors.primaryText} size={20} />}
                      </Pressable>
                    );
                  })}
                  {!!cap && cap !== 'full' && (
                    <Text style={[styles.capNote, { color: colors.text3 }]}>{t('管理员设置了最高到「(*)」', aiModeName(cap))}</Text>
                  )}
                </>
              )}
              <View style={styles.end} />
            </ScrollView>
          </View>
        );
      }}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { flexShrink: 1 },
  segments: { flexDirection: 'row', marginHorizontal: spacing.page, marginBottom: spacing.sm, padding: 2, borderRadius: radius.block },
  segment: { flex: 1, height: 32, borderRadius: radius.block - 2, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { fontWeight: '600' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  groupTitle: { ...typography.caption, paddingHorizontal: spacing.xl, paddingTop: spacing.md, paddingBottom: spacing.xs },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.xl },
  modeRow: { paddingVertical: spacing.md },
  label: { flex: 1 },
  modeName: { fontWeight: '500' },
  tile: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  end: { height: spacing.sm },
  capNote: { ...typography.caption, paddingHorizontal: spacing.xl, paddingTop: spacing.sm },
});
