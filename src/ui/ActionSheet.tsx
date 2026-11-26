import type { LucideIcon } from 'lucide-react-native';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeInLeft, FadeInRight } from 'react-native-reanimated';

import { UserAvatar } from './Avatar';
import { BottomSheet, type SheetControl } from './BottomSheet';
import { Icon } from './Icon';
import { MenuDivider } from './List';
import { t, useTranslations } from './i18n';
import { pushLayer, removeLayer } from './ModalStack';
import { colorsFor, pressed, size, spacing, typography, useColors, type Colors } from './tokens';

const TEXTS = ['返回'] as const;

/** 面板最高占屏幕的比例（同网页窄屏 DooSheet 的 70vh） */
const MAX_HEIGHT_RATIO = 0.7;

export interface MenuItem {
  key: string;
  label: string;
  /** 左侧图标 */
  icon?: LucideIcon;
  /** 图标颜色，默认次要文字色（danger 时为危险色） */
  iconColor?: string;
  /** 图标画成实心（如收藏星标） */
  iconFilled?: boolean;
  /** 图标尺寸，默认 20；格子固定 20 宽、图标居中，文字起点不变（同网页：细线圆圈放大到 22、实心星标缩到 18，看起来与其他图标一样大） */
  iconSize?: number;
  /** 左侧色点（颜色），与图标二选一 */
  dot?: string;
  /** 左侧头像（选人，如交给哪个 AI 员工），与图标二选一 */
  avatar?: { uri: string; name: string };
  /** 文字画成标签：这个颜色的字压在同色淡底上（工作流状态，同网页） */
  tag?: string;
  /** 当前项：右侧打勾 */
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** 内容还在加载：整行换成转圈，点不了 */
  loading?: boolean;
  onPress?: () => void;
  /** 下级菜单：点了在面板里推进一层，顶部出现返回 */
  children?: MenuItem[][];
}

export interface ActionSheetOptions {
  /** 顶部标题（如「选择状态」），不给时只有拖拽条 */
  title?: string;
  /** 分组的菜单项，组间一条细分隔线（宫格模式不分组） */
  groups: MenuItem[][];
  /** 第一层各组上方的小标题，按下标对应 groups（如选模型时写来源名） */
  groupTitles?: string[];
  /** 固定深色（预览页），不跟随主题 */
  dark?: boolean;
  /** 菜单项上方的自定义内容（如应用页胶囊的应用条），只在第一层显示；select 同菜单项：先收起，收起后执行 */
  header?: (select: (action: () => void) => void, colors: Colors) => ReactNode;
  /** 第一层排成宫格（50 灰底圆角图标块下面写名称，每格 71 宽从左往右排满换行，如应用页胶囊；同网页窄屏 DooDropdown 的 grid），只认图标、danger、disabled */
  grid?: boolean;
  /** 宫格上方的小标题（如胶囊写当前应用名称） */
  gridTitle?: string;
}

export interface ActionSheetHandle {
  /** 打开后换内容（如收藏状态、工作流查回来了）；已关闭时忽略 */
  update: (patch: Partial<Pick<ActionSheetOptions, 'title' | 'groups'>>) => void;
  close: () => void;
}

type SheetStore = ReturnType<typeof createStore>;

/** 面板内容与开关：调用方 update / close，面板订阅内容、登记收起方法 */
function createStore(initial: ActionSheetOptions) {
  let options = initial;
  let closed = false;
  let close: (() => void) | null = null;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => options,
    update: (patch: Partial<ActionSheetOptions>) => {
      if (closed) return;
      options = { ...options, ...patch };
      listeners.forEach((listener) => listener());
    },
    close: () => close?.(),
    bindClose: (fn: () => void) => {
      close = fn;
    },
    markClosed: () => {
      closed = true;
      close = null;
    },
  };
}

/**
 * 底部操作面板（同网页窄屏的 DooDropdown）：放进弹窗栈，盖在页面和其他弹窗之上。
 * 整行可点、左侧图标或色点、当前项打勾；组间色带；底部「取消」；带下级的项在面板里推进一层。
 * 最高占屏幕 70%（同网页窄屏），超出时中间滚动。
 * 选中一项先收起，收起后再执行。触感由调用方决定（长按打开的在长按处轻震，点按钮打开的不震）
 */
export function showActionSheet(options: ActionSheetOptions): ActionSheetHandle {
  const store = createStore(options);
  pushLayer((key) => <ActionSheet layerKey={key} store={store} />);
  return { update: store.update, close: store.close };
}

function ActionSheet({ layerKey, store }: { layerKey: number; store: SheetStore }) {
  useTranslations(TEXTS);
  const themeColors = useColors();
  const options = useSyncExternalStore(store.subscribe, store.get);
  const colors = options.dark ? colorsFor('dark') : themeColors;
  const { height: screenHeight } = useWindowDimensions();
  /** 推进去的上级项（按 key 找，内容更新后仍对得上） */
  const [path, setPath] = useState<string[]>([]);
  const [forward, setForward] = useState(true);
  /** 选中的项，收起后执行 */
  const pending = useRef<(() => void) | undefined>(undefined);

  useEffect(() => store.markClosed, [store]);

  let groups = options.groups;
  let parent: MenuItem | undefined;
  for (const key of path) {
    parent = groups.flat().find((item) => item.key === key);
    if (!parent?.children) break;
    groups = parent.children;
  }
  const title = parent?.label ?? options.title;

  const onClose = () => {
    store.markClosed();
    removeLayer(layerKey);
    pending.current?.();
  };

  const select = (item: MenuItem, control: SheetControl) => {
    if (item.disabled || item.loading) return;
    if (item.children) {
      setForward(true);
      setPath([...path, item.key]);
      return;
    }
    pending.current = item.onPress;
    control.close();
  };

  const selectHeader = (action: () => void, control: SheetControl) => {
    pending.current = action;
    control.close();
  };

  const back = () => {
    setForward(false);
    setPath(path.slice(0, -1));
  };

  return (
    <BottomSheet onClose={onClose} colors={colors}>
      {(control) => {
        store.bindClose(control.close);
        return (
          <View style={[styles.body, { maxHeight: screenHeight * MAX_HEIGHT_RATIO }]}>
            {(title !== undefined || parent) && (
              <View style={[styles.header, { marginTop: control.top }]}>
                {parent && (
                  <Pressable onPress={back} hitSlop={8} style={({ pressed: down }) => [styles.back, down && { opacity: pressed.iconOpacity }]}>
                    <Icon icon={ChevronLeft} color={colors.primaryText} size={24} />
                    <Text style={[typography.body, { color: colors.primaryText }]}>{t('返回')}</Text>
                  </Pressable>
                )}
                <Text style={[typography.title2, styles.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
              </View>
            )}
            {/* 没有标题栏时内容从拖拽条下面滚过（顶部空白放进滚动区）；有标题栏时标题栏让出拖拽条那一条 */}
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={title === undefined && !parent && { paddingTop: control.top }}
              showsVerticalScrollIndicator={false}
            >
              <Animated.View key={path.length} entering={path.length || !forward ? (forward ? FadeInRight : FadeInLeft).duration(200) : undefined}>
                {!parent && options.header?.((action) => selectHeader(action, control), colors)}
                {options.grid && !parent ? (
                  <>
                    {!!options.gridTitle && <Text style={[styles.gridTitle, { color: colors.text3 }]} numberOfLines={1}>{options.gridTitle}</Text>}
                    <View style={[styles.grid, { paddingTop: options.gridTitle ? spacing.md : spacing.xxl }]}>
                      {groups.flat().map((item) => <Tile key={item.key} item={item} colors={colors} onPress={() => select(item, control)} />)}
                    </View>
                  </>
                ) : (
                  groups
                    .map((group, index) => ({ group, heading: parent ? undefined : options.groupTitles?.[index] }))
                    .filter(({ group }) => group.length > 0)
                    .map(({ group, heading }, index) => (
                      <Fragment key={group[0].key}>
                        {index > 0 && <MenuDivider colors={colors} />}
                        {!!heading && <Text style={[styles.groupTitle, { color: colors.text3 }]} numberOfLines={1}>{heading}</Text>}
                        {group.map((item) => <Row key={item.key} item={item} colors={colors} onPress={() => select(item, control)} />)}
                      </Fragment>
                    ))
                )}
              </Animated.View>
            </ScrollView>
            <Pressable
              onPress={control.dismiss}
              style={({ pressed: down }) => [styles.cancel, { backgroundColor: down ? colors.fillPressed : colors.fill }]}
            >
              <Text style={[typography.body, { color: colors.text }]}>{t('取消')}</Text>
            </Pressable>
          </View>
        );
      }}
    </BottomSheet>
  );
}

function Row({ item, colors, onPress }: { item: MenuItem; colors: Colors; onPress: () => void }) {
  if (item.loading) {
    return (
      <View style={styles.row}>
        <ActivityIndicator style={styles.spinner} color={colors.text3} />
      </View>
    );
  }
  const color = item.disabled ? colors.text4 : item.danger ? colors.danger : colors.text;
  return (
    <Pressable
      disabled={item.disabled}
      onPress={onPress}
      style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
    >
      {item.icon ? (
        <View style={styles.iconBox}>
          <Icon icon={item.icon} color={item.disabled ? colors.text4 : item.danger ? colors.danger : item.iconColor ?? colors.text2} filled={item.iconFilled} size={item.iconSize ?? 20} />
        </View>
      ) : item.dot ? (
        <View style={styles.dotBox}><View style={[styles.dot, { backgroundColor: item.dot }]} /></View>
      ) : item.avatar ? (
        <UserAvatar uri={item.avatar.uri} name={item.avatar.name} size={32} />
      ) : null}
      {item.tag ? (
        <View style={styles.tagBox}>
          <Text style={[typography.callout, styles.tag, { color: item.tag, backgroundColor: tint(item.tag, colors) }]} numberOfLines={1}>{item.label}</Text>
        </View>
      ) : (
        <Text style={[typography.body, styles.label, { color }]} numberOfLines={1}>{item.label}</Text>
      )}
      {item.children ? (
        <Icon icon={ChevronRight} color={colors.text3} size={18} />
      ) : item.checked ? (
        <Icon icon={Check} color={colors.primaryText} size={20} />
      ) : null}
    </Pressable>
  );
}

function Tile({ item, colors, onPress }: { item: MenuItem; colors: Colors; onPress: () => void }) {
  const color = item.disabled ? colors.text4 : item.danger ? colors.danger : colors.text;
  return (
    <Pressable disabled={item.disabled} onPress={onPress} style={styles.tile}>
      {({ pressed: down }) => (
        <>
          <View style={[styles.tileIcon, { backgroundColor: down ? colors.fillPressed : colors.fill }]}>
            {item.icon && <Icon icon={item.icon} color={item.disabled || item.danger ? color : item.iconColor ?? colors.text2} size={24} />}
          </View>
          <Text style={[styles.tileLabel, { color }]} numberOfLines={1}>{item.label}</Text>
        </>
      )}
    </Pressable>
  );
}

/** 标签淡底：#RRGGBB 加 10% 不透明度（同网页 color-mix 10%），其他写法用灰底 */
function tint(color: string, colors: Colors): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? `${color}1A` : colors.fill;
}

const styles = StyleSheet.create({
  body: { flexShrink: 1 },
  header: { height: 44, justifyContent: 'center', paddingHorizontal: spacing.sm },
  back: { position: 'absolute', left: spacing.xs, zIndex: 1, flexDirection: 'row', alignItems: 'center', gap: 2, height: 44, paddingRight: spacing.md },
  title: { textAlign: 'center', marginHorizontal: 88 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  row: { minHeight: size.rowSingle, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.xl },
  spinner: { flex: 1 },
  label: { flex: 1 },
  tagBox: { flex: 1, alignItems: 'flex-start' },
  tag: { height: 28, lineHeight: 28, paddingHorizontal: spacing.sm, borderRadius: 4, overflow: 'hidden' },
  iconBox: { width: 20, alignItems: 'center', justifyContent: 'center' },
  dotBox: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 12, height: 12, borderRadius: 6 },
  groupTitle: { ...typography.caption, paddingHorizontal: spacing.xl, paddingTop: spacing.md, paddingBottom: spacing.xs },
  gridTitle: { ...typography.caption, paddingHorizontal: 18, paddingTop: spacing.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 27, paddingHorizontal: 7.5, paddingBottom: spacing.xl },
  tile: { width: 71, alignItems: 'center', gap: 10 },
  tileIcon: { width: 50, height: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { fontSize: 11, lineHeight: 14, maxWidth: '100%', paddingHorizontal: 2 },
  cancel: { height: 46, marginHorizontal: spacing.lg, marginTop: spacing.sm, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
