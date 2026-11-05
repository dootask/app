import {
  Bold, ChevronDown, Italic, Link, List, ListOrdered, ListTodo, Strikethrough, TextQuote, Underline, type LucideIcon,
} from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { BottomSheet } from '../../../ui/BottomSheet';
import { Icon } from '../../../ui/Icon';
import { t } from '../../../ui/i18n';
import { type Colors, inputTypography, radius, size, spacing, typography } from '../../../ui/tokens';
import { shellRequest } from '../../shared-webview/shellRpc';
import type { WebMember, WebMentionSection } from '../message/types';
import { EMPTY_COMPOSE, type ComposeValue, type Mention, type MentionChar, type PickerChar } from './compose';
import { BOT_COMMAND_MAX_TEXT, MentionPicker, slashReplacement, slashSections, useMentionSections } from './MentionPicker';

export const FULL_EDITOR_TEXTS = ['收起', '发送', '完成', '加载失败', '输入消息...', '插入链接', '请输入完整的链接地址'] as const;

/** 工具栏：作用于选中文字，没有选中时作用于接着输入的文字（引用、列表作用于所在行） */
const TOOLS: { key: string; icon: LucideIcon; name: string; value: string | boolean }[] = [
  { key: 'bold', icon: Bold, name: 'bold', value: true },
  { key: 'strike', icon: Strikethrough, name: 'strike', value: true },
  { key: 'italic', icon: Italic, name: 'italic', value: true },
  { key: 'underline', icon: Underline, name: 'underline', value: true },
  { key: 'blockquote', icon: TextQuote, name: 'blockquote', value: true },
  { key: 'link', icon: Link, name: 'link', value: true },
  { key: 'ordered', icon: ListOrdered, name: 'list', value: 'ordered' },
  { key: 'bullet', icon: List, name: 'list', value: 'bullet' },
  { key: 'check', icon: ListTodo, name: 'list', value: 'unchecked' },
];

type Formats = Record<string, unknown>;

/** 编辑器页面发来的消息（见网页端 utils/sharedWebViewEditorPage.js） */
type PageMessage =
  | { type: 'boot' }
  | { type: 'ready' }
  | { type: 'change'; html: string; text: string; mentions: Mention[]; plain: boolean }
  | { type: 'state'; formats: Formats }
  /** atStart：符号前面没有内容（机器人命令只在开头出） */
  | { type: 'query'; query: { char: PickerChar; text: string; atStart: boolean } | null };

function isActive(formats: Formats, tool: (typeof TOOLS)[number]) {
  const current = formats[tool.name];
  if (tool.key === 'check') return current === 'checked' || current === 'unchecked';
  if (tool.key === 'link') return !!current;
  return current === tool.value;
}

/**
 * 全屏编辑（带格式工具栏）：第二个 WebView 里运行与网页输入框相同的 Quill，发出的 HTML 与网页一致
 * 收起时把内容交回输入栏：没有格式时变回纯文本，有格式时输入栏以富文本草稿显示
 */
export function FullEditor({ value, append, chars, botCommands, title, edit, colors, userId, loadMembers, mentionSource, onClose, onSend }: {
  value: ComposeValue;
  /** 进入时追加在末尾的文字 */
  append?: string;
  /** 可用的候选符号（单聊没有 @） */
  chars: readonly MentionChar[];
  /** / 菜单里的机器人命令（机器人会话） */
  botCommands: 'manager' | 'own' | null;
  /** 回复、编辑时的标题 */
  title: string;
  /** 编辑消息：发送键显示「完成」 */
  edit: boolean;
  colors: Colors;
  userId: number;
  loadMembers: () => Promise<WebMember[]>;
  mentionSource: (char: string, query: string, exclude: number[]) => Promise<WebMentionSection[]>;
  onClose: (value: ComposeValue) => void;
  onSend: (value: ComposeValue) => void;
}) {
  const insets = useSafeAreaInsets();
  // 底部让出键盘与安全区中高的那个，随键盘动画逐帧变化：工具栏贴着键盘升降，键盘收到安全区以下时停在安全区上方
  const keyboard = useReanimatedKeyboardAnimation();
  const pageStyle = useAnimatedStyle(() => ({ paddingBottom: Math.max(insets.bottom, -keyboard.height.get()) }));
  const webRef = useRef<ComponentRef<typeof WebView>>(null);
  const [page, setPage] = useState<{ page: string; html: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const booted = useRef(false);
  const content = useRef(value);
  const [canSend, setCanSend] = useState(value.text.trim().length > 0);
  const [formats, setFormats] = useState<Formats>({});
  const [query, setQuery] = useState<{ char: PickerChar; query: string; atStart: boolean; textLength: number } | null>(null);
  const [linking, setLinking] = useState(false);
  // / 菜单在本地列出；其余候选与输入栏一样取
  const slash = query?.char === '/' ? query : null;
  const remote = useMentionSections({ query: query && !slash ? { char: query.char as MentionChar, query: query.query } : null, userId, loadMembers, mentionSource });
  const sections = slash
    ? slashSections({ keyword: slash.query, chars, botCommands: slash.atStart && slash.textLength <= BOT_COMMAND_MAX_TEXT ? botCommands : null })
    : remote.sections;
  const loading = !slash && remote.loading;

  // 进入时取一次页面与初始内容
  const [initial] = useState(() => ({ value, append }));
  useEffect(() => {
    shellRequest<{ page: string; html: string }>('dialog.editorPage', { ...initial.value }).then(setPage).catch(() => setFailed(true));
  }, [initial]);

  const call = useCallback((method: string, arg?: unknown) => {
    webRef.current?.injectJavaScript(`window.editor.${method}(${arg === undefined ? '' : JSON.stringify(arg)});true;`);
  }, []);

  const theme = {
    bg: colors.surface, text: colors.text, secondary: colors.text3, placeholder: colors.text4, link: colors.link, quote: colors.text4,
  };
  const themeKey = JSON.stringify(theme);
  useEffect(() => {
    if (booted.current) call('theme', JSON.parse(themeKey));
  }, [themeKey, call]);

  const onMessage = (event: WebViewMessageEvent) => {
    const message = JSON.parse(event.nativeEvent.data) as PageMessage;
    switch (message.type) {
      case 'boot':
        booted.current = true;
        call('init', { html: page?.html ?? '', append: initial.append, placeholder: t('输入消息...'), colors: theme, chars: [...chars, '/'] });
        break;
      case 'ready':
        // Android 的 requestFocus 同时弹出键盘（patches/react-native-webview），页面里程序聚焦本身不弹
        webRef.current?.requestFocus();
        break;
      case 'change': {
        const { html, text, mentions, plain } = message;
        content.current = !text.trim() ? EMPTY_COMPOSE : plain ? { text, mentions } : { text, mentions, html };
        setCanSend(text.trim().length > 0);
        break;
      }
      case 'state':
        setFormats(message.formats);
        break;
      case 'query':
        setQuery(message.query && { char: message.query.char, query: message.query.text, atStart: message.query.atStart, textLength: content.current.text.length });
        break;
    }
  };

  const pressTool = (tool: (typeof TOOLS)[number]) => {
    if (tool.key !== 'link') {
      webRef.current?.injectJavaScript(`window.editor.toggle(${JSON.stringify(tool.name)},${JSON.stringify(tool.value)});true;`);
    } else if (isActive(formats, tool)) {
      call('unlink');
    } else {
      setLinking(true);
    }
  };

  const close = () => onClose(content.current);

  return (
    <Modal visible animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <Animated.View style={[styles.page, { backgroundColor: colors.surface, paddingTop: insets.top }, pageStyle]}>
        <View style={[styles.bar, { borderBottomColor: colors.separator }]}>
          <Pressable hitSlop={8} onPress={close} accessibilityLabel={t('收起')} style={styles.barButton}>
            {({ pressed: down }) => <Icon icon={ChevronDown} color={down ? colors.text3 : colors.text} size={26} />}
          </Pressable>
          <Text style={[typography.title2, styles.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
          <Pressable
            disabled={!canSend}
            onPress={() => onSend(content.current)}
            style={({ pressed: down }) => [styles.send, { backgroundColor: canSend ? colors.primary : colors.fill, opacity: down ? 0.8 : 1 }]}
          >
            <Text style={[typography.subhead, styles.sendText, { color: canSend ? '#FFFFFF' : colors.text4 }]}>{t(edit ? '完成' : '发送')}</Text>
          </Pressable>
        </View>
        <View style={styles.body}>
          {page && (
            <WebView
              ref={webRef}
              source={{ html: page.page }}
              originWhitelist={['*']}
              onMessage={onMessage}
              keyboardDisplayRequiresUserAction={false}
              hideKeyboardAccessoryView
              style={{ backgroundColor: colors.surface }}
            />
          )}
          {!page && !failed && <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
          {failed && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>}
          {query && (sections.length > 0 || loading) && (
            <View style={styles.picker}>
              <MentionPicker
                sections={sections}
                loading={loading}
                char={query.char}
                colors={colors}
                onPick={(char, item) => (char === '/' ? call('replaceQuery', slashReplacement(item)) : call('mention', { char, id: item.id, name: item.name }))}
              />
            </View>
          )}
        </View>
        <View style={[styles.tools, { borderTopColor: colors.separator }]}>
          <View style={styles.toolsRow}>
            {TOOLS.map((tool) => {
              const active = isActive(formats, tool);
              return (
                <Pressable
                  key={tool.key}
                  onPress={() => pressTool(tool)}
                  style={({ pressed: down }) => [styles.tool, (active || down) && { backgroundColor: active ? colors.primarySoft : colors.fillPressed }]}
                >
                  <Icon icon={tool.icon} color={active ? colors.primaryText : colors.text2} size={22} />
                </Pressable>
              );
            })}
          </View>
        </View>
        {linking && (
          <LinkSheet
            colors={colors}
            onSubmit={(url) => call('link', url)}
            onClose={() => {
              // 弹窗关闭时会收起键盘，关完再回到编辑器
              setLinking(false);
              webRef.current?.requestFocus();
            }}
          />
        )}
      </Animated.View>
    </Modal>
  );
}

/** 插入链接：输入网址的底部弹窗（会话全屏编辑、任务描述编辑共用） */
export function LinkSheet({ colors, onSubmit, onClose }: { colors: Colors; onSubmit: (url: string) => void; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const trimmed = url.trim();
  return (
    <BottomSheet
      title={t('插入链接')}
      onClose={onClose}
      right={({ close }) => (
        <Pressable
          hitSlop={8}
          disabled={!trimmed}
          onPress={() => {
            onSubmit(trimmed);
            close();
          }}
        >
          <Text style={[typography.body, { color: trimmed ? colors.primaryText : colors.text4 }]}>{t('完成')}</Text>
        </Pressable>
      )}
    >
      <View style={styles.sheetBody}>
        <TextInput
          value={url}
          onChangeText={setUrl}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder={t('请输入完整的链接地址')}
          placeholderTextColor={colors.text3}
          style={[inputTypography.body, styles.input, { backgroundColor: colors.fill, color: colors.text }]}
        />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  bar: { height: size.navBar, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  barButton: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center' },
  send: { minWidth: 64, height: 32, paddingHorizontal: spacing.md, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  sendText: { fontWeight: '600' },
  body: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  picker: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  tools: { borderTopWidth: StyleSheet.hairlineWidth },
  toolsRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: spacing.xs, paddingVertical: spacing.xs },
  tool: { width: 40, height: size.touch, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
  sheetBody: { paddingHorizontal: spacing.page, paddingBottom: spacing.md },
  input: { height: 44, borderRadius: radius.block, paddingHorizontal: spacing.md },
});
