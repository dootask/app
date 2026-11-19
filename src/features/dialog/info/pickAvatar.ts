import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { CameraDenied } from '../composer/pickFiles';

/** 头像上传前缩到的边长 */
const AVATAR_SIZE = 512;

/** 从相册选一张，裁成正方形后缩小，转成带前缀的 base64；取消时为 null */
export async function pickAvatar(): Promise<string | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1] });
  if (result.canceled) return null;
  return encodeImage(result.assets[0].uri, { width: AVATAR_SIZE, height: AVATAR_SIZE });
}

/** 从相册多选，返回本地地址；取消时为空 */
export async function pickImages(limit: number): Promise<{ uri: string; width: number; height: number }[]> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: limit });
  return result.canceled ? [] : result.assets.map(({ uri, width, height }) => ({ uri, width, height }));
}

/** 拍一张照片，返回本地地址；取消时为空，没有相机权限时 reject CameraDenied */
export async function takePhoto(): Promise<{ uri: string; width: number; height: number }[]> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new CameraDenied();
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'] });
  return result.canceled ? [] : result.assets.map(({ uri, width, height }) => ({ uri, width, height }));
}

/** 缩放（不传尺寸则不缩）后转成带前缀的 base64 */
export async function encodeImage(uri: string, resize?: { width?: number; height?: number }): Promise<string> {
  const context = ImageManipulator.manipulate(uri);
  if (resize) context.resize(resize);
  const image = await context.renderAsync();
  try {
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
    return `data:image/jpeg;base64,${saved.base64}`;
  } finally {
    image.release();
    context.release();
  }
}
