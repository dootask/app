import { encodeImage } from '../dialog/info/pickAvatar';
import { shellRequest } from '../shared-webview/shellRpc';

/** 一轮最多带几张（同网页 AI 助手） */
export const AI_IMAGE_MAX = 5;
/** 最长边缩到（视觉模型的推荐尺寸，同网页） */
const MAX_SIDE = 1568;

/** 压缩（最长边 1568、JPEG）后经网页传到服务端（compose.upload），返回发送时带的路径 */
export async function uploadAiImage({ uri, width, height }: { uri: string; width: number; height: number }): Promise<string> {
  const resize = Math.max(width, height) <= MAX_SIDE ? undefined : width >= height ? { width: MAX_SIDE } : { height: MAX_SIDE };
  const image = await encodeImage(uri, resize);
  const { path } = await shellRequest<{ path: string; url: string }>('compose.upload', { image });
  return path;
}
