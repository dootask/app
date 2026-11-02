import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { AssetField, getPermissionsAsync, MediaType, Query, requestPermissionsAsync } from 'expo-media-library';
import { Platform } from 'react-native';

import type { LocalFile } from '../upload';

/**
 * 加号面板的最近照片，以及发送前的压缩（没勾原图时）
 */

const RECENT_COUNT = 20;
/** 不勾原图时的长边上限与 JPEG 质量；已经够小的图不重新编码 */
const COMPRESS_SIDE = 1920;
const COMPRESS_QUALITY = 0.8;
const COMPRESS_MIN_BYTES = 300 * 1024;

export type PhotoAccess = 'granted' | 'ask' | 'denied';

export async function photoAccess(request = false): Promise<PhotoAccess> {
  const permission = await (request ? requestPermissionsAsync(false, ['photo']) : getPermissionsAsync(false, ['photo']));
  if (permission.granted) return 'granted';
  return permission.canAskAgain ? 'ask' : 'denied';
}

export async function loadRecentPhotos(): Promise<LocalFile[]> {
  const assets = await new Query()
    .eq(AssetField.MEDIA_TYPE, MediaType.IMAGE)
    // Android 没有 EXIF 的图（下载、保存的）拍摄时间为空，按拍摄时间排不到前面
    .orderBy({ key: Platform.OS === 'android' ? AssetField.MODIFICATION_TIME : AssetField.CREATION_TIME, ascending: false })
    .limit(RECENT_COUNT)
    .exe();
  return Promise.all(assets.map(async (asset) => {
    const [uri, name, shape] = await Promise.all([asset.getUri(), asset.getFilename(), asset.getShape()]);
    return {
      uri,
      name,
      size: new File(uri).size,
      mimeType: /\.png$/i.test(name) ? 'image/png' : /\.gif$/i.test(name) ? 'image/gif' : 'image/jpeg',
      media: { kind: 'image' as const, width: shape?.width ?? 0, height: shape?.height ?? 0 },
    };
  }));
}

/** 压缩一张图；视频、动图和够小的图原样返回 */
export async function compressPhoto(file: LocalFile): Promise<LocalFile> {
  const { media } = file;
  if (media?.kind !== 'image' || file.mimeType === 'image/gif') return file;
  const longest = Math.max(media.width, media.height);
  if (longest <= COMPRESS_SIDE && file.size <= COMPRESS_MIN_BYTES) return file;
  const context = ImageManipulator.manipulate(file.uri);
  if (longest > COMPRESS_SIDE) context.resize(media.width >= media.height ? { width: COMPRESS_SIDE } : { height: COMPRESS_SIDE });
  const image = await context.renderAsync();
  try {
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: COMPRESS_QUALITY });
    const size = new File(saved.uri).size;
    // 重新编码反而变大时留原图
    if (size >= file.size) return file;
    return {
      uri: saved.uri,
      name: file.name.replace(/\.[^.]*$/, '') + '.jpg',
      size,
      mimeType: 'image/jpeg',
      media: { kind: 'image', width: saved.width, height: saved.height },
    };
  } finally {
    image.release();
    context.release();
  }
}
