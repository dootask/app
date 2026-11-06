import { Image } from 'expo-image';
import { Camera, Ellipsis, Eye, FolderOpen, ImageDown, Images, Paperclip, Plus, Share2, Trash2, X } from 'lucide-react-native';
import { useCallback, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { pressed, radius, spacing, typography, type Colors } from '../../ui/tokens';
import { measureInWindow } from '../../../packages/chat-ui/src';
import type { MenuItem, MenuRequest, Rect } from '../dialog/ActionMenu';
import { CameraDenied, pickDocuments, pickFromLibrary, takeWithCamera } from '../dialog/composer/pickFiles';
import { cancelDownload, FILE_ACTION_TEXTS, isAbort, openWithSystem, saveToAlbum, shareFile, useDownloadProgress } from '../dialog/fileActions';
import { fileKind, formatBytes } from '../dialog/message/MessageBody';
import { cancelUpload, uploadFile, UploadCancelled, useUploadProgress, type LocalFile } from '../dialog/upload';
import { openMediaPreview } from '../media';
import { taskApi } from './api';
import { confirmDialog } from '../../ui/Dialog';
import { AddRow, RowSeparator, SectionButton, TaskSection } from './TaskSection';
import { toastError } from './useTaskStatusMenu';
import type { TaskFile } from './useTaskSession';

export const FILES_TEXTS = [
  ...FILE_ACTION_TEXTS, '附件', '添加附件', '相册', '拍摄', '文件', '在线预览', '删除', '删除文件', '你确定要删除文件【(*)】吗？',
  '共(*)个文件，仅显示最新50个', '打开失败', '上传失败', '未开启相机权限', '文件 (*) 太大，不能超过：(*)', '取消上传',
] as const;

/** 进画廊的图片（同网页） */
const IMAGE_EXTS = ['jpg', 'jpeg', 'webp', 'gif', 'png'];
/** 列表最多显示几个（服务器只给最新的这么多） */
const LIST_LIMIT = 50;
const ICON_SIZE = 40;

const PICKERS = { library: pickFromLibrary, camera: takeWithCamera, file: pickDocuments };

/** 下载缓存与进度的键（与消息的分开） */
const fileKey = (id: number) => `task-file-${id}`;

interface Pending {
  localId: string;
  file: LocalFile;
}

let uploadSeq = 0;

/**
 * 上传附件：选好的文件逐个直接传到任务对话（服务器随之记为附件），列表顶部显示上传中的文件与进度，可取消。
 * 由任务页持有：从属性的加号里选了附件时，附件区还没出现就开始上传
 */
export function useTaskUploads(taskId: number) {
  const [pending, setPending] = useState<Pending[]>([]);

  const upload = useCallback(async (source: keyof typeof PICKERS) => {
    let files: LocalFile[];
    try {
      files = await PICKERS[source]();
    } catch (error) {
      showToast({ message: error instanceof CameraDenied ? t('未开启相机权限') : (error as Error).message || t('上传失败'), type: 'error' });
      return;
    }
    if (files.length === 0) return;
    try {
      const target = await taskApi.uploadTarget(taskId);
      const big = files.find((file) => file.size > target.maxSize);
      if (big) showToast({ message: t('文件 (*) 太大，不能超过：(*)', big.name, formatBytes(target.maxSize)), type: 'error' });
      const accepted = files.filter((file) => file.size <= target.maxSize).map((file) => ({ localId: `task-upload-${++uploadSeq}`, file }));
      setPending((list) => [...accepted, ...list]);
      await Promise.all(accepted.map(async ({ localId, file }) => {
        try {
          const data = await uploadFile(localId, file, target, 0);
          await taskApi.fileSent(data).catch(() => {});
        } catch (error) {
          if (!(error instanceof UploadCancelled)) showToast({ message: (error as Error).message || t('上传失败'), type: 'error' });
        } finally {
          setPending((list) => list.filter((item) => item.localId !== localId));
        }
      }));
    } catch (error) {
      toastError(error);
    }
  }, [taskId]);

  return { pending, upload };
}

export type TaskUploads = ReturnType<typeof useTaskUploads>;

/** 选上传来源的菜单项 */
export function uploadSources(upload: TaskUploads['upload']): MenuItem[] {
  return [
    { key: 'library', label: t('相册'), icon: Images, onPress: () => upload('library') },
    { key: 'camera', label: t('拍摄'), icon: Camera, onPress: () => upload('camera') },
    { key: 'file', label: t('文件'), icon: FolderOpen, onPress: () => upload('file') },
  ];
}

/**
 * 附件：图片点开画廊，其他文件下载后用系统打开（下载中再点取消）；右侧更多里在线预览、分享、删除。
 * 能编辑时标题右侧加号上传（相册、拍摄、文件）；没有附件时只在能编辑时显示，为「添加附件」
 */
export function TaskFiles({ files, fileNum, uploads, editable, language, colors, openMenu }: {
  files: TaskFile[];
  fileNum: number;
  uploads: TaskUploads;
  editable: boolean;
  language: string;
  colors: Colors;
  openMenu: (request: MenuRequest) => void;
}) {
  const { pending, upload } = uploads;
  const addRef = useRef<ComponentRef<typeof View>>(null);
  const addRowRef = useRef<ComponentRef<typeof View>>(null);

  const pickSource = (anchor: Rect, align: 'left' | 'right') => openMenu({
    anchor,
    align,
    inset: spacing.page,
    groups: [uploadSources(upload)],
  });
  const pressAdd = (ref: RefObject<ComponentRef<typeof View> | null>, align: 'left' | 'right') => {
    if (ref.current) measureInWindow(ref.current).then((anchor) => pickSource(anchor, align)).catch(() => {});
  };

  const open = (file: TaskFile) => {
    if (IMAGE_EXTS.includes(file.ext)) {
      const images = files.filter((item) => IMAGE_EXTS.includes(item.ext));
      openMediaPreview({
        kind: 'pictures',
        paths: images.map((item) => item.path),
        position: Math.max(0, images.findIndex((item) => item.id === file.id)),
        language,
      });
      return;
    }
    if (cancelDownload(fileKey(file.id))) return;
    taskApi.fileUrl(file.id)
      .then(({ url, name }) => openWithSystem(fileKey(file.id), url, name, file.size))
      .catch((error: unknown) => !isAbort(error) && showToast({ message: t('打开失败'), type: 'error' }));
  };

  const remove = (file: TaskFile) => {
    confirmDialog({ title: t('删除文件'), message: t('你确定要删除文件【(*)】吗？', file.name), okText: t('删除'), okStyle: 'destructive' })
      .then(() => taskApi.deleteFile(file.id).catch(toastError), () => {});
  };

  const more = (file: TaskFile, anchor: Rect) => {
    const image = IMAGE_EXTS.includes(file.ext);
    const failed = (error: unknown) => !isAbort(error) && toastError(error);
    const items: MenuItem[] = image
      ? [
        {
          key: 'save',
          label: t('保存到相册'),
          icon: ImageDown,
          onPress: () => saveToAlbum(fileKey(file.id), file.path)
            .then(() => showToast({ message: t('已保存到相册'), type: 'success' }), failed),
        },
        { key: 'share', label: t('分享'), icon: Share2, onPress: () => shareFile(fileKey(file.id), file.path).catch(failed) },
      ]
      : [
        // 系统里没有能打开的应用时，网页的文件预览页可以在线预览
        { key: 'view', label: t('在线预览'), icon: Eye, onPress: () => taskApi.openFile(file.id).catch(failed) },
        {
          key: 'share',
          label: t('分享'),
          icon: Share2,
          onPress: () => taskApi.fileUrl(file.id).then(({ url, name }) => shareFile(fileKey(file.id), url, name, file.size)).catch(failed),
        },
      ];
    openMenu({
      anchor,
      align: 'right',
      inset: spacing.page,
      groups: editable ? [items, [{ key: 'delete', label: t('删除'), icon: Trash2, danger: true, onPress: () => remove(file) }]] : [items],
    });
  };

  if (!editable && files.length === 0) return null;
  const empty = files.length === 0 && pending.length === 0;

  return (
    <TaskSection
      title={t('附件')}
      count={files.length > 0 ? Math.max(fileNum, files.length) : 0}
      action={editable && !empty ? (
        <SectionButton ref={addRef} icon={Plus} label={t('添加附件')} colors={colors} onPress={() => pressAdd(addRef, 'right')} />
      ) : undefined}
      colors={colors}
    >
      {fileNum > LIST_LIMIT && (
        <Text style={[typography.footnote, styles.tip, { color: colors.text3 }]}>{t('共(*)个文件，仅显示最新50个', fileNum)}</Text>
      )}
      {pending.map((item, index) => (
        <View key={item.localId}>
          {index > 0 && <RowSeparator left={ROW_INDENT} colors={colors} />}
          <PendingRow item={item} colors={colors} />
        </View>
      ))}
      {files.map((file, index) => (
        <View key={file.id}>
          {(index > 0 || pending.length > 0) && <RowSeparator left={ROW_INDENT} colors={colors} />}
          <FileRow file={file} colors={colors} onPress={() => open(file)} onMore={(anchor) => more(file, anchor)} />
        </View>
      ))}
      {empty && (
        <View ref={addRowRef} collapsable={false}>
          <AddRow icon={Paperclip} label={t('添加附件')} colors={colors} onPress={() => pressAdd(addRowRef, 'left')} />
        </View>
      )}
    </TaskSection>
  );
}

const ROW_INDENT = spacing.lg + ICON_SIZE + spacing.md;

function FileIcon({ file, progress, colors }: { file: Pick<TaskFile, 'ext' | 'thumb'>; progress: number | null; colors: Colors }) {
  const [color, icon] = fileKind(file.ext);
  if (IMAGE_EXTS.includes(file.ext) && file.thumb && progress === null) {
    return <Image source={file.thumb} contentFit="cover" style={[styles.icon, { backgroundColor: colors.fill }]} />;
  }
  return (
    <View style={[styles.icon, { backgroundColor: color }]}>
      {progress !== null && <View style={[styles.fill, { height: `${progress * 100}%` }]} />}
      <Icon icon={progress !== null ? X : icon} color="#FFFFFF" size={20} />
    </View>
  );
}

function FileRow({ file, colors, onPress, onMore }: { file: TaskFile; colors: Colors; onPress: () => void; onMore: (anchor: Rect) => void }) {
  const progress = useDownloadProgress(fileKey(file.id));
  const moreRef = useRef<ComponentRef<typeof View>>(null);
  const pressMore = () => {
    if (moreRef.current) measureInWindow(moreRef.current).then(onMore).catch(() => {});
  };
  return (
    <Pressable onPress={onPress} style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}>
      <FileIcon file={file} progress={progress} colors={colors} />
      <View style={styles.main}>
        <Text style={[typography.callout, { color: colors.text }]} numberOfLines={1} ellipsizeMode="middle">{file.name}</Text>
        <Text style={[typography.caption, { color: colors.text3 }]} numberOfLines={1}>
          {progress !== null ? `${formatBytes(file.size * progress)} / ${formatBytes(file.size)}` : formatBytes(file.size)}
        </Text>
      </View>
      <Pressable
        ref={moreRef}
        hitSlop={8}
        accessibilityLabel={t('更多')}
        onPress={pressMore}
        style={({ pressed: down }) => [styles.more, down && { opacity: pressed.iconOpacity }]}
      >
        <Icon icon={Ellipsis} color={colors.text3} size={20} />
      </Pressable>
    </Pressable>
  );
}

/** 上传中：进度填充图标底色，点 × 取消 */
function PendingRow({ item, colors }: { item: Pending; colors: Colors }) {
  const progress = useUploadProgress(item.localId) ?? 0;
  const ext = item.file.name.split('.').pop()?.toLowerCase() ?? '';
  return (
    <Pressable
      accessibilityLabel={t('取消上传')}
      onPress={() => cancelUpload(item.localId)}
      style={({ pressed: down }) => [styles.row, down && { backgroundColor: colors.fillPressed }]}
    >
      <FileIcon file={{ ext, thumb: '' }} progress={progress} colors={colors} />
      <View style={styles.main}>
        <Text style={[typography.callout, { color: colors.text }]} numberOfLines={1} ellipsizeMode="middle">{item.file.name}</Text>
        <Text style={[typography.caption, { color: colors.text3 }]} numberOfLines={1}>
          {`${formatBytes(item.file.size * progress)} / ${formatBytes(item.file.size)}`}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tip: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 64, paddingLeft: spacing.lg, paddingRight: spacing.sm },
  icon: { width: ICON_SIZE, height: ICON_SIZE, borderRadius: radius.block, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.35)' },
  main: { flex: 1, gap: 2 },
  more: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
});
