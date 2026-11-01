import { File } from 'expo-file-system';

/** 录好待发送的语音，文件在缓存里，发出或丢弃后删除 */
export interface LocalRecord {
  uri: string;
  /** 毫秒 */
  duration: number;
}

/** 接口要的格式：带音频类型的 base64 */
export async function recordBase64(uri: string): Promise<string> {
  return `data:audio/m4a;base64,${await new File(uri).base64()}`;
}

export function deleteRecord(uri: string) {
  try {
    new File(uri).delete();
  } catch {
    // 缓存文件删不掉不影响使用，系统会回收
  }
}
