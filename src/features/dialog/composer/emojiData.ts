import { shellRequest } from '../../shared-webview/shellRpc';

export interface EmojiCategory {
  type: string;
  emojis: string[];
}

/** 表情包或贴纸：发送时只用 asset、name、src */
export interface Emoticon {
  name: string;
  asset: string;
  src: string;
  /** 快捷表情匹配的关键词（贴纸没有） */
  keys?: string[];
}

export interface EmoticonPack {
  name: string;
  icon: string;
  items: Emoticon[];
}

/** 数据不随会话变化：进程内只取一次，失败了下次再取 */
function once<T>(method: string) {
  let loading: Promise<T> | null = null;
  return () => {
    loading ??= shellRequest<T>(method).catch((error: unknown) => {
      loading = null;
      throw error;
    });
    return loading;
  };
}

export const loadEmojis = once<EmojiCategory[]>('dialog.emojis');
export const loadEmoticons = once<EmoticonPack[]>('dialog.emoticons');
export const searchStickers = (key: string) => shellRequest<Emoticon[]>('dialog.stickerSearch', { key });

const QUICK_TEXT_MAX = 8;
const QUICK_PER_PACK = 2;
const QUICK_MAX = 20;

/** 可能触发快捷表情的输入：不含空格的短文字 */
export function quickKeyword(text: string): string {
  return text.length <= QUICK_TEXT_MAX && !/\s/.test(text) ? text : '';
}

/** 名称或关键词恰好等于输入的表情，每个表情包最多两个 */
export function matchEmoticons(packs: EmoticonPack[], text: string): Emoticon[] {
  const result: Emoticon[] = [];
  for (const pack of packs) {
    if (result.length >= QUICK_MAX) break;
    result.push(...pack.items.filter((item) => item.name === text || item.keys?.includes(text)).slice(0, QUICK_PER_PACK));
  }
  return result;
}
