import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, GestureHandlerRootView, useTapGesture } from 'react-native-gesture-handler';
import { KeyboardGestureArea } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useDerivedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatViewContext, INPUT_NATIVE_ID, type ChatContextValue } from './context';
import { MessageList, type MessageListHandle } from './MessageList';
import type { ChatViewHandle, ChatViewProps } from './types';
import { useBottomInset } from './useBottomInset';

/**
 * 会话主视图。布局（自上而下）：导航栏（浮在最上层）、消息列表、输入栏；面板贴底，藏在屏幕外。
 *
 * 键盘或面板弹出时，列表与输入栏作为一个整体上移（只改 transform，不触发布局），
 * 位移逐帧跟随底部占用；列表内容区不因键盘改变尺寸，所以弹键盘不会造成列表重排。
 */
function ChatViewInner<T>(props: ChatViewProps<T>, ref: React.Ref<ChatViewHandle>) {
  const {
    messages, header, composer, accessory, panels, defaultPanelHeight = 300, renderScrollToBottom, floating, scrollLock, hasNewer, onJumpToLatest,
  } = props;
  const insets = useSafeAreaInsets();
  const { keyboard, keyboardDragging, panel, panelHeight, settledBottom, inputRef, controller } = useBottomInset(defaultPanelHeight);
  const scrollLocked = useDerivedValue(() => keyboardDragging.value || !!scrollLock?.value);
  const listRef = useRef<MessageListHandle>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [composerHeight, setComposerHeight] = useState(0);

  const safeBottom = insets.bottom;
  const bodyStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.max(0, Math.max(keyboard.value, panel.value) - safeBottom) }],
  }));
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: panelHeight - panel.value }],
  }));

  // 离开底部时记下当时最新的一条，之后排在它前面的都算新消息
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const messagesRef = useRef(messages);
  useLayoutEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const onAtBottomChange = useCallback((atBottom: boolean) => {
    setAnchorId(atBottom ? null : (messagesRef.current[0]?.id ?? null));
  }, []);
  // 数据不含最新消息时没有「新消息」可数：补齐到最新的那一刻，以当时最新的一条为准
  const [prevHasNewer, setPrevHasNewer] = useState(hasNewer);
  if (hasNewer !== prevHasNewer) {
    setPrevHasNewer(hasNewer);
    if (!hasNewer && anchorId !== null) setAnchorId(messages[0]?.id ?? null);
  }
  const newCount = useMemo(() => {
    if (!anchorId || hasNewer) return 0;
    const index = messages.findIndex((m) => m.id === anchorId);
    return index < 0 ? 0 : index;
  }, [anchorId, hasNewer, messages]);
  const showScrollToBottom = !!renderScrollToBottom && (anchorId !== null || !!hasNewer);

  const scrollToBottom = useCallback(async () => {
    if (hasNewer && onJumpToLatest) {
      await onJumpToLatest();
      listRef.current?.scrollToBottom(false);
    } else {
      listRef.current?.scrollToBottom();
    }
  }, [hasNewer, onJumpToLatest]);

  useImperativeHandle(ref, () => ({
    scrollToBottom: () => void scrollToBottom(),
    dismissInput: () => controller.dismiss(),
    scrollToMessage: (id, options) => listRef.current?.scrollToMessage(id, options),
  }), [scrollToBottom, controller]);

  // 系统返回键先收起面板（键盘由系统自己收）
  useEffect(() => {
    if (!controller.activePanel) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => controller.dismiss());
    return () => sub.remove();
  }, [controller]);

  const tap = useTapGesture({ runOnJS: true, onActivate: () => controller.dismiss() });

  const context = useMemo<ChatContextValue>(() => ({ controller, inputRef }), [controller, inputRef]);

  const onHeaderLayout = useCallback((e: LayoutChangeEvent) => setHeaderHeight(e.nativeEvent.layout.height), []);
  const onComposerLayout = useCallback((e: LayoutChangeEvent) => setComposerHeight(e.nativeEvent.layout.height), []);

  const visiblePanel = controller.activePanel ? panels?.[controller.activePanel] : null;

  return (
    <ChatViewContext.Provider value={context}>
      {/* 下拉收键盘的手势区必须包在 GestureHandlerRootView 外面：列表是 RNGH 的滚动视图，
          它一激活，RNGH 根视图就把后续触摸事件截走直接交给它，根视图里面的原生视图再也收不到 move，键盘就不跟手 */}
      <KeyboardGestureArea
        style={styles.root}
        interpolator="ios"
        offset={composerHeight}
        textInputNativeID={INPUT_NATIVE_ID}
      >
        <GestureHandlerRootView style={styles.fill}>
          <Animated.View style={[styles.body, { top: headerHeight }, bodyStyle]}>
            <View style={styles.fill}>
              <GestureDetector gesture={tap}>
                <View style={styles.fill} collapsable={false}>
                  <MessageList
                    ref={listRef}
                    messages={messages}
                    currentUserId={props.currentUserId}
                    renderMessage={props.renderMessage}
                    renderDay={props.renderDay}
                    highlightColor={props.highlightColor}
                    loadingIndicator={props.loadingIndicator}
                    topInset={Math.max(0, settledBottom - safeBottom)}
                    hasEarlier={props.hasEarlier}
                    loadingEarlier={props.loadingEarlier}
                    onLoadEarlier={props.onLoadEarlier}
                    hasNewer={hasNewer}
                    loadingNewer={props.loadingNewer}
                    onLoadNewer={props.onLoadNewer}
                    scrollLocked={scrollLocked}
                    onAtBottomChange={onAtBottomChange}
                    onVisibleChange={props.onVisibleChange}
                  />
                </View>
              </GestureDetector>
              <View style={styles.floating} pointerEvents="box-none">
                {floating}
                {showScrollToBottom && (
                  <Pressable onPress={() => void scrollToBottom()}>
                    {renderScrollToBottom({ newCount })}
                  </Pressable>
                )}
              </View>
              {accessory != null && <View style={styles.accessory}>{accessory}</View>}
            </View>
            <View onLayout={onComposerLayout} style={{ paddingBottom: safeBottom }}>
              {composer}
            </View>
          </Animated.View>
          <Animated.View
            pointerEvents={controller.activePanel ? 'auto' : 'none'}
            style={[styles.panel, { height: panelHeight, paddingBottom: safeBottom }, panelStyle]}
          >
            {visiblePanel}
          </Animated.View>
          {header != null && (
            <View onLayout={onHeaderLayout} style={styles.header}>
              {header}
            </View>
          )}
        </GestureHandlerRootView>
      </KeyboardGestureArea>
    </ChatViewContext.Provider>
  );
}

export const ChatView = forwardRef(ChatViewInner) as <T>(
  props: ChatViewProps<T> & { ref?: React.Ref<ChatViewHandle> },
) => React.ReactElement;

const styles = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  fill: { flex: 1 },
  body: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  header: { position: 'absolute', left: 0, right: 0, top: 0 },
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  floating: { position: 'absolute', right: 12, bottom: 12, gap: 12 },
  accessory: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
