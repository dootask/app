import { X } from 'lucide-react-native';
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useState, type ReactNode } from 'react';
import { BackHandler, Keyboard, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ScrollViewProps } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from './Icon';
import { t } from './i18n';
import { LayerContext, leaveLayer } from './ModalStack';
import { pressed, radius, spacing, typography, useColors, type Colors } from './tokens';

/** 弹出与拖动回弹：临界阻尼，不过冲（同 iOS 系统抽屉） */
const SPRING = { duration: 450, dampingRatio: 1 };
/** 关闭时先滑出再卸载 */
const CLOSE_DURATION = 200;
/** 下拉超过这个距离或速度即关闭 */
const DISMISS_DISTANCE = 120;
const DISMISS_VELOCITY = 800;
/** 顶部至少留出的空隙（看得到下面的页面，知道这是弹窗） */
const TOP_GAP = 40;
/** 宽屏（平板）上不铺满：限宽居中贴底 */
const WIDE_SCREEN = 600;
const MAX_WIDTH = 540;
/** 没有顶栏时拖拽条那一条的高度：上 8 + 拖拽条 5 + 下 12 */
const GRABBER_AREA = spacing.sm + 5 + spacing.md;

/**
 * 开着（没在关闭）的弹窗数。换一个弹窗是卸掉这个、挂上那个：挂上时还有开着的弹窗（又不是叠上去的），说明是接替，
 * 遮罩直接沿用不再从透明淡入（否则会闪一下）
 */
const openSheets = { count: 0 };

/** 叠在另一个弹窗上（overlay）：下面的弹窗还在，遮罩照常淡入 */
const StackedContext = createContext(false);

export interface SheetControl {
  /** 滑出后调用 onClose */
  close: () => void;
  /** 用户要关（同点遮罩）：有 beforeClose 时先问 */
  dismiss: () => void;
  /** 列表弹窗（list）里列表要留出的底部空白：加到 contentContainerStyle 的 paddingBottom，让内容能滚过底部安全区 */
  bottom: number;
  /** 没有顶栏时拖拽条浮在内容上，内容顶部要留出的空白（滚动区加到 contentContainerStyle 的 paddingTop，内容就能滚到拖拽条下面）；有顶栏时为 0 */
  top: number;
}

/** 列表弹窗（list）的底部空白，给 SheetScrollView 用；不是列表弹窗为 0 */
const SheetBottomContext = createContext(0);

/**
 * 列表弹窗（list）里收尾的竖向滚动区：用法同 ScrollView，内容下面自动留出底部安全区，
 * 内容能一直滚到屏幕底边、滚到底时最后一项仍在安全区之上（FlatList 等列表自己加 control.bottom）
 */
export function SheetScrollView({ style, contentContainerStyle, children, ...props }: ScrollViewProps) {
  const bottom = useContext(SheetBottomContext);
  return (
    <ScrollView {...props} style={style} contentContainerStyle={{ paddingBottom: bottom }}>
      <View style={contentContainerStyle}>{children}</View>
    </ScrollView>
  );
}

/**
 * 底部弹窗（docs/native-ui-spec.md §5）：拖拽条、居中标题，下拉或点遮罩、系统返回键关闭
 * 顶栏：有确认操作（right）时左上「取消」（cancelText 可换）、右上确认；只是查看或选一下就关的弹窗右上角为圆形 ×
 * 盖在页面之上的浮层（不是新页面），由使用方按条件渲染；键盘弹出时整体抬到键盘上方
 * children 可以是函数，拿到 close 在操作完成后关闭
 * 不给 title 时没有顶栏，只留拖拽条：拖拽条那一条浮在内容上（透明底），内容自己用 control.top 留出顶部空白，
 *   滚动时内容从拖拽条下面穿过、到弹窗顶边才被切掉；拖拽条那一条仍可下拉关闭
 * 宽屏（≥600，平板）限宽 540 居中贴底
 * beforeClose：用户要关（点遮罩、下拉、返回键、取消）时先问，resolve 才关；close 控制不经过它
 * overlay：叠在本弹窗上的下一层弹窗（选人、选位置等），本弹窗原样留在下面，关掉上层回到本弹窗；按条件给，没有时为 false / null
 * list：内容以竖向滚动区收尾（表单、列表），弹窗底部不垫安全区，内容滚进安全区直到屏幕底边：滚动区用 SheetScrollView，
 *   FlatList 等把 control.bottom 加进 contentContainerStyle（滚到底时最后一项仍在安全区之上）；底部是固定内容（按钮、输入栏）的弹窗不用
 */
export function BottomSheet({ title, left, cancelText, right, onClose, beforeClose, children, overlay, fill, list, colors: fixedColors }: {
  title?: string;
  /** 标题左侧的操作，替换默认的「取消」（如二级页的返回）；函数形式拿到 dismiss 等 */
  left?: ReactNode | ((control: SheetControl) => ReactNode);
  /** 默认左上按钮的文字，不传为「取消」（只是查看的弹窗用「关闭」） */
  cancelText?: string;
  /** 右上角的确认操作（如「发送」「完成」），有它时不显示 ×；函数形式拿到 close，操作完成后关闭 */
  right?: ReactNode | ((control: SheetControl) => ReactNode);
  onClose: () => void;
  beforeClose?: () => Promise<void>;
  children: ReactNode | ((control: SheetControl) => ReactNode);
  overlay?: ReactNode;
  /** 占满可用高度（内容是会变长的列表时，避免加载后跳高） */
  fill?: boolean;
  list?: boolean;
  /** 固定配色（如预览页固定深色），不给时跟随主题 */
  colors?: Colors;
}) {
  const themeColors = useColors();
  const colors = fixedColors ?? themeColors;
  // 在弹窗栈里（如输入弹窗）时遮罩由栈来画，这里只留点击关闭
  const layerKey = useContext(LayerContext);
  const stacked = useContext(StackedContext);
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const keyboard = useReanimatedKeyboardAnimation();
  const [height, setHeight] = useState(screenHeight);
  const offset = useSharedValue(screenHeight);
  const [replacing] = useState(() => !stacked && openSheets.count > 0);
  const backdrop = useSharedValue(replacing ? 1 : 0);
  const opened = useSharedValue(false);
  const closing = useSharedValue(false);
  const finished = useSharedValue(false);
  const [isClosing, setIsClosing] = useState(false);

  useLayoutEffect(() => {
    openSheets.count += 1;
    return () => {
      if (!closing.get()) openSheets.count -= 1;
    };
  }, [closing]);

  const finish = useCallback(() => {
    if (finished.get()) return;
    finished.set(true);
    onClose();
  }, [finished, onClose]);
  const close = useCallback(() => {
    if (closing.get()) return;
    closing.set(true);
    setIsClosing(true);
    openSheets.count -= 1;
    if (layerKey !== null) leaveLayer(layerKey);
    Keyboard.dismiss();
    backdrop.set(withTiming(0, { duration: CLOSE_DURATION }));
    offset.set(withTiming(height, { duration: CLOSE_DURATION }, () => {
      runOnJS(finish)();
    }));
  }, [closing, layerKey, backdrop, offset, height, finish]);

  // 兜底：若切后台或布局变化导致关闭动画回调丢失，确保按时卸载，不残留透明全屏遮罩
  useEffect(() => {
    if (!isClosing) return;
    const timer = setTimeout(() => {
      if (finished.get()) return;
      console.warn('[BottomSheet] 关闭动画中断，走兜底卸载');
      finish();
    }, CLOSE_DURATION + 150);
    return () => clearTimeout(timer);
  }, [isClosing, finished, finish]);

  // 用户发起的关闭：有 beforeClose 时先弹回原位再问
  const requestClose = useCallback(() => {
    if (closing.get()) return;
    if (!beforeClose) {
      close();
      return;
    }
    offset.set(withSpring(0, SPRING));
    beforeClose().then(close, () => {});
  }, [closing, beforeClose, close, offset]);

  // 只在打开时收起页面的键盘：弹窗高度变化会换 close，不能跟着再收一次（会把弹窗内输入框的键盘收掉）
  // 用 layout effect：早于内容的 effect，内容在 useEffect 里聚焦输入框不会被这里收掉，键盘与弹窗同时升起
  useLayoutEffect(() => {
    Keyboard.dismiss();
  }, []);

  // 只注册一次：叠在弹窗栈里时，后弹的层后注册、先响应，重新注册会排到最前、盖住上面的层
  const onBack = useEffectEvent(() => requestClose());
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, []);

  const onLayout = (layoutHeight: number) => {
    if (closing.get()) return;
    setHeight(layoutHeight);
    if (!opened.get()) {
      opened.set(true);
      offset.set(layoutHeight);
      offset.set(withSpring(0, SPRING));
      backdrop.set(withTiming(1, { duration: CLOSE_DURATION }));
    }
  };

  // 只有顶栏响应下拉，内容区留给滚动与输入
  const pan = usePanGesture({
    maxPointers: 1,
    activeOffsetY: 8,
    failOffsetY: -8,
    onUpdate: (event) => {
      'worklet';
      if (closing.get()) return;
      offset.set(Math.max(0, event.translationY));
    },
    onDeactivate: (event) => {
      'worklet';
      if (closing.get()) return;
      if (!event.canceled && (event.translationY > DISMISS_DISTANCE || event.velocityY > DISMISS_VELOCITY)) {
        runOnJS(requestClose)();
        return;
      }
      offset.set(withSpring(0, SPRING));
    },
  });

  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdrop.get() }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: offset.get() }],
    // 列表弹窗的安全区由内容垫（control.bottom），键盘弹起时这里只补键盘高出安全区的部分，离键盘的距离与固定内容的弹窗一致
    paddingBottom: list ? Math.max(0, -keyboard.height.get() - insets.bottom) : Math.max(insets.bottom, -keyboard.height.get()) + spacing.sm,
  }));
  const floating = title === undefined;
  const control = { close, dismiss: requestClose, bottom: insets.bottom + spacing.sm, top: floating ? GRABBER_AREA : 0 };

  const maxHeight = screenHeight - insets.top - TOP_GAP;
  const sideInset = screenWidth >= WIDE_SCREEN ? (screenWidth - MAX_WIDTH) / 2 : 0;
  return (
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, layerKey === null && { backgroundColor: colors.overlay }, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={requestClose} />
      </Animated.View>
      <Animated.View
        style={[styles.sheet, { backgroundColor: colors.surface, maxHeight, left: sideInset, right: sideInset }, fill && { height: maxHeight }, sheetStyle]}
        onLayout={(event) => onLayout(event.nativeEvent.layout.height)}
      >
        <GestureDetector gesture={pan}>
          <View
            collapsable={false}
            style={floating && styles.floating}
          >
            <View style={[styles.grabber, { backgroundColor: colors.text4 }]} />
            {!floating && (
              <View style={styles.bar}>
                <View style={styles.side}>
                  {(typeof left === 'function' ? left(control) : left) ?? (!!right && (
                    <Pressable onPress={requestClose} hitSlop={8} style={({ pressed: down }) => down && { opacity: pressed.iconOpacity }}>
                      <Text style={[typography.callout, { color: colors.text2 }]}>{cancelText ?? t('取消')}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={[typography.title2, styles.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
                <View style={[styles.side, styles.sideRight]}>
                  {right
                    ? (typeof right === 'function' ? right(control) : right)
                    : (
                      <Pressable onPress={requestClose} hitSlop={10} style={({ pressed: down }) => [styles.close, { backgroundColor: colors.fill }, down && { opacity: pressed.iconOpacity }]}>
                        <Icon icon={X} color={colors.text2} size={18} />
                      </Pressable>
                    )}
                </View>
              </View>
            )}
          </View>
        </GestureDetector>
        <View style={[styles.content, fill && styles.contentFill]}>
          <SheetBottomContext value={list ? control.bottom : 0}>{typeof children === 'function' ? children(control) : children}</SheetBottomContext>
        </View>
      </Animated.View>
      {/* 上层自己画遮罩、自己关，不跟着本弹窗所在的弹窗栈 */}
      {!!overlay && (
        <LayerContext value={null}>
          <StackedContext value>{overlay}</StackedContext>
        </LayerContext>
      )}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden',
  },
  grabber: { alignSelf: 'center', width: 36, height: 5, borderRadius: 2.5, marginTop: spacing.sm },
  // 没有顶栏时拖拽条那一条浮在内容上（盖在内容之上，仍接下拉手势）
  floating: { position: 'absolute', top: 0, left: 0, right: 0, height: GRABBER_AREA, zIndex: 1 },
  // 标题与内容之间留出空白，不贴着
  bar: { flexDirection: 'row', alignItems: 'center', height: 48, paddingHorizontal: spacing.page, marginBottom: spacing.sm },
  side: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  sideRight: { justifyContent: 'flex-end', gap: spacing.md },
  title: { flexShrink: 1, textAlign: 'center' },
  close: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  content: { flexShrink: 1 },
  // 撑满时内容区占满剩余高度，子元素可用 flex: 1
  contentFill: { flex: 1 },
});
