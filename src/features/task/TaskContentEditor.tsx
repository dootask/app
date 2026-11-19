import { Stack, router, usePreventRemove } from 'expo-router';
import {
  Bold, Heading, ImagePlus, Italic, Link, List, ListOrdered, ListTodo, Underline, type LucideIcon,
} from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { showDialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { t, useTranslations } from '../../ui/i18n';
import { PageHeader } from '../../ui/PageHeader';
import { radius, spacing, typography, useColors } from '../../ui/tokens';
import { useEditorKeyboard } from '../../ui/useEditorKeyboard';
import { useAppTheme } from '../../bridge/messages/theme';
import { FULL_EDITOR_TEXTS, LinkSheet } from '../dialog/composer/FullEditor';
import { encodeImage, pickImages } from '../dialog/info/pickAvatar';
import { useCoverTopLayer } from '../shared-webview/useCoverTopLayer';
import { addForm } from './addForm';
import { taskApi } from './api';
import { toastError, toastMsg } from './useTaskStatusMenu';

const TEXTS = [
  ...FULL_EDITOR_TEXTS, '编辑描述', '保存', '加载失败', '详细描述...', '修改的内容尚未保存，确定要放弃修改吗？', '放弃', '取消', '图片',
] as const;

/** 插入的图片缩到的最大宽度 */
const IMAGE_MAX_WIDTH = 1600;
/** 一次最多选几张 */
const IMAGE_LIMIT = 9;

type Tool = 'checklist' | 'bullist' | 'numlist' | 'heading' | 'bold' | 'italic' | 'underline' | 'link' | 'image';

const TOOLS: { key: Tool; icon: LucideIcon }[] = [
  { key: 'checklist', icon: ListTodo },
  { key: 'bullist', icon: List },
  { key: 'numlist', icon: ListOrdered },
  { key: 'heading', icon: Heading },
  { key: 'bold', icon: Bold },
  { key: 'italic', icon: Italic },
  { key: 'underline', icon: Underline },
  { key: 'link', icon: Link },
  { key: 'image', icon: ImagePlus },
];

/** 编辑器页面发来的消息（见网页端 utils/sharedWebViewTaskEditorPage.js） */
type PageMessage =
  | { type: 'boot' }
  | { type: 'ready' }
  | { type: 'error' }
  | { type: 'change'; dirty: boolean }
  | { type: 'state'; formats: Partial<Record<Tool, boolean>> }
  | { type: 'content'; html: string }
  | { type: 'blurred' };

/**
 * 任务描述编辑页：第二个 WebView 里运行与网页任务描述相同的 TinyMCE，保存的 HTML 与网页一致；
 * 工具栏贴着键盘，图片从相册选（保存时服务器转存），有改动时离开要确认。
 * id 为 0 时编辑新建任务的描述：原文取自新建表单（addForm），保存只写回表单（提交任务时才上传）
 */
export function TaskContentEditor({ id }: { id: number }) {
  useTranslations(TEXTS);
  useCoverTopLayer();
  const colors = useColors();
  const { themeName } = useAppTheme();
  const { pageStyle, toolsStyle } = useEditorKeyboard();
  const webRef = useRef<ComponentRef<typeof WebView>>(null);
  const [page, setPage] = useState<{ page: string; html: string; base: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formats, setFormats] = useState<Partial<Record<Tool, boolean>>>({});
  const [linking, setLinking] = useState(false);
  const booted = useRef(false);
  // 编辑器就绪后离开页面都先让它失焦：WebView 被移除前收起键盘，否则键盘会留在上一页（iOS 侧滑由手势开始时收起）
  const [focusable, setFocusable] = useState(false);
  const pendingLeave = useRef<(() => void) | null>(null);
  // 保存时向页面要内容，回来的 content 消息交给它
  const pendingContent = useRef<((html: string) => void) | null>(null);

  useEffect(() => {
    taskApi.editorPage(id).then((res) => setPage(id > 0 ? res : { ...res, html: addForm.get().content })).catch(() => setFailed(true));
  }, [id]);

  const call = useCallback((method: string, arg?: unknown) => {
    webRef.current?.injectJavaScript(`window.editor.${method}(${arg === undefined ? '' : JSON.stringify(arg)});true;`);
  }, []);

  const theme = {
    bg: colors.surface, text: colors.text, placeholder: colors.text4, link: colors.link, fill: colors.fill, primary: colors.primary, primarySoft: colors.primarySoft,
    // 清单勾选后的白勾（同网页 on-accent）
    onAccent: '#FFFFFF',
  };
  const themeKey = JSON.stringify(theme);
  useEffect(() => {
    if (booted.current) call('theme', JSON.parse(themeKey));
  }, [themeKey, call]);

  const leave = (go: () => void) => {
    pendingLeave.current = go;
    call('blur');
  };

  // 只在有改动时拦下离开（确认放弃）：iOS 原生侧滑拦不住，会先滑走再被挂回来，所以有改动时关掉侧滑
  const disablePrevention = usePreventRemove(focusable && dirty, ({ repeat }) => {
    showDialog({ title: t('修改的内容尚未保存，确定要放弃修改吗？'), buttons: [
      { text: t('取消'), style: 'cancel' },
      { text: t('放弃'), style: 'destructive', onPress: () => leave(repeat) },
    ] });
  });

  const onMessage = (event: WebViewMessageEvent) => {
    const message = JSON.parse(event.nativeEvent.data) as PageMessage;
    switch (message.type) {
      case 'boot':
        booted.current = true;
        call('init', { html: page?.html ?? '', base: page?.base ?? '', placeholder: t('详细描述...'), colors: theme, dark: themeName === 'dark' });
        break;
      case 'ready':
        setFocusable(true);
        webRef.current?.requestFocus();
        break;
      case 'error':
        setFailed(true);
        break;
      case 'change':
        setDirty(message.dirty);
        break;
      case 'state':
        setFormats(message.formats);
        break;
      case 'content':
        pendingContent.current?.(message.html);
        pendingContent.current = null;
        break;
      case 'blurred':
        setFocusable(false);
        disablePrevention();
        pendingLeave.current?.();
        pendingLeave.current = null;
        break;
    }
  };

  const insertImages = async () => {
    const images = await pickImages(IMAGE_LIMIT);
    for (const image of images) {
      const src = await encodeImage(image.uri, image.width > IMAGE_MAX_WIDTH ? { width: IMAGE_MAX_WIDTH } : undefined);
      call('insertImage', src);
    }
    webRef.current?.requestFocus();
  };

  const pressTool = (key: Tool) => {
    if (key === 'image') {
      insertImages().catch(toastError);
    } else if (key === 'link') {
      if (formats.link) call('unlink');
      else setLinking(true);
    } else {
      call('command', key);
    }
  };

  const save = () => {
    setSaving(true);
    new Promise<string>((resolve) => {
      pendingContent.current = resolve;
      call('getContent');
    })
      .then((html) => {
        if (id > 0) return taskApi.saveContent(id, html).then(toastMsg);
        addForm.update({ content: html });
        return undefined;
      })
      .then(() => leave(() => router.back()))
      .catch(toastError)
      .finally(() => setSaving(false));
  };

  const ready = !!page && !failed;
  return (
    <Animated.View style={[styles.page, { backgroundColor: colors.surface }, pageStyle]}>
      <Stack.Screen options={{ gestureEnabled: !dirty }} />
      <PageHeader
        title={t('编辑描述')}
        colors={colors}
        onBack={() => (focusable && !dirty ? leave(() => router.back()) : router.back())}
        right={(
          <Pressable
            disabled={!dirty || saving}
            onPress={save}
            style={({ pressed: down }) => [styles.save, { backgroundColor: dirty ? colors.primary : colors.fill, opacity: down ? 0.85 : 1 }]}
          >
            {saving
              ? <ActivityIndicator size="small" color="#FFFFFF" />
              : <Text style={[typography.subhead, styles.saveText, { color: dirty ? '#FFFFFF' : colors.text4 }]}>{t('保存')}</Text>}
          </Pressable>
        )}
      />
      <View style={styles.body}>
        {page && !failed && (
          <WebView
            ref={webRef}
            source={{ html: page.page, baseUrl: page.base }}
            originWhitelist={['*']}
            onMessage={onMessage}
            keyboardDisplayRequiresUserAction={false}
            hideKeyboardAccessoryView
            style={{ backgroundColor: colors.surface }}
          />
        )}
        {!page && !failed && <ActivityIndicator style={styles.placeholder} color={colors.text3} />}
        {failed && <Text style={[typography.subhead, styles.placeholder, { color: colors.text3 }]}>{t('加载失败')}</Text>}
      </View>
      {ready && (
        <Animated.View style={[styles.tools, { borderTopColor: colors.separator }, toolsStyle]}>
          {TOOLS.map((tool) => {
            const active = !!formats[tool.key];
            return (
              <Pressable
                key={tool.key}
                onPress={() => pressTool(tool.key)}
                accessibilityLabel={tool.key === 'image' ? t('图片') : undefined}
                style={({ pressed: down }) => [styles.tool, (active || down) && { backgroundColor: active ? colors.primarySoft : colors.fillPressed }]}
              >
                <Icon icon={tool.icon} color={active ? colors.primaryText : colors.text2} size={20} />
              </Pressable>
            );
          })}
        </Animated.View>
      )}
      {linking && (
        <LinkSheet
          colors={colors}
          onSubmit={(url) => call('link', url)}
          onClose={() => {
            setLinking(false);
            webRef.current?.requestFocus();
          }}
        />
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  save: { minWidth: 56, height: 30, marginRight: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontWeight: '600' },
  body: { flex: 1 },
  placeholder: { marginTop: spacing.xxl * 2, textAlign: 'center' },
  tools: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  tool: { width: 36, height: 36, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center' },
});
