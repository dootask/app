import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Camera, Images } from 'lucide-react-native';

import { showToast } from '../../../bridge/modules/eeui/ToastHost';
import { showActionSheet } from '../../../ui/ActionSheet';
import { t } from '../../../ui/i18n';
import { CameraDenied } from '../composer/pickFiles';

/** 换头像用到的文案，调用方并进自己的 useTranslations */
export const AVATAR_TEXTS = ['相册', '拍摄', '未开启相机权限', '操作失败'] as const;

/** 头像上传前缩到的边长 */
const AVATAR_SIZE = 512;

export type AvatarSource = 'library' | 'camera';

/** 从相册选或拍一张，裁成正方形后缩小，转成带前缀的 base64；取消时为 null，没有相机权限时 reject CameraDenied */
async function pickAvatar(source: AvatarSource): Promise<string | null> {
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1] };
  if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new CameraDenied();
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled) return null;
  return encodeImage(result.assets[0].uri, { width: AVATAR_SIZE, height: AVATAR_SIZE });
}

/** 从指定来源取头像，取到才回调；出错直接提示 */
function avatarFrom(source: AvatarSource, onPicked: (image64: string) => void) {
  pickAvatar(source).then((image64) => image64 && onPicked(image64)).catch((error: unknown) => {
    showToast({ message: t(error instanceof CameraDenied ? '未开启相机权限' : '操作失败'), type: 'error' });
  });
}

/** 换头像的来源菜单项（相册、拍摄） */
export function avatarSources(onPicked: (image64: string) => void) {
  return [
    { key: 'library', label: t('相册'), icon: Images, onPress: () => avatarFrom('library', onPicked) },
    { key: 'camera', label: t('拍摄'), icon: Camera, onPress: () => avatarFrom('camera', onPicked) },
  ];
}

/** 弹出来源菜单（相册、拍摄）选头像，取到才回调 */
export function chooseAvatar(onPicked: (image64: string) => void) {
  showActionSheet({ groups: [avatarSources(onPicked)] });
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
