import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

import type { LocalFile } from '../upload';

/**
 * 加号面板的来源：相册、拍摄、文件。取消选择时返回空数组；没有相机权限时 reject CameraDenied
 */

/** 一次最多选几张（与网页一致：每张一条消息） */
const LIBRARY_LIMIT = 9;

export class CameraDenied extends Error {}

function fromAsset(asset: ImagePicker.ImagePickerAsset): LocalFile {
  const video = asset.type === 'video';
  return {
    uri: asset.uri,
    name: asset.fileName || asset.uri.split('/').pop() || (video ? 'video.mp4' : 'image.jpg'),
    size: asset.fileSize ?? new File(asset.uri).size,
    mimeType: asset.mimeType ?? (video ? 'video/mp4' : 'image/jpeg'),
    media: { kind: video ? 'video' : 'image', width: asset.width, height: asset.height },
  };
}

export async function pickFromLibrary(): Promise<LocalFile[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: true,
    selectionLimit: LIBRARY_LIMIT,
    orderedSelection: true,
  });
  return result.canceled ? [] : result.assets.map(fromAsset);
}

export async function takeWithCamera(): Promise<LocalFile[]> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new CameraDenied();
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images', 'videos'] });
  return result.canceled ? [] : result.assets.map(fromAsset);
}

export async function pickDocuments(): Promise<LocalFile[]> {
  // 拷到缓存：Android 的 content 地址读不到原名，上传也不必再依赖临时读取授权
  const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (result.canceled) return [];
  return result.assets.map((asset) => ({
    uri: asset.uri,
    name: asset.name,
    size: asset.size ?? new File(asset.uri).size,
    mimeType: asset.mimeType || 'application/octet-stream',
  }));
}
