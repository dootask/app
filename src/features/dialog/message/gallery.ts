import type { Block, WebMsg } from './types';

/** 正文里有原图的图片（含引用、思考过程、列表里的） */
function blockImages(blocks: Block[], out: string[]) {
  for (const block of blocks) {
    if (block.t === 'img') {
      if (block.url) out.push(block.url);
    } else if (block.t === 'quote' || block.t === 'reasoning') {
      blockImages(block.blocks, out);
    } else if (block.t === 'list') {
      block.items.forEach((item) => blockImages(item.blocks, out));
    }
  }
}

/** 一段正文里有原图的图片 */
export function imageUrls(blocks: Block[]): string[] {
  const out: string[] = [];
  blockImages(blocks, out);
  return out;
}

/** 会话画廊：图片消息与正文图片的原图及所属消息，按时间从早到晚；msgs 为从新到旧 */
export function galleryItems(msgs: readonly Pick<WebMsg, 'id' | 'body'>[]): { url: string; id: number }[] {
  const items: { url: string; id: number }[] = [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const { body, id } = msgs[i];
    const urls: string[] = [];
    if (body.kind === 'image') urls.push(body.url);
    else if (body.kind === 'rich') blockImages(body.blocks, urls);
    urls.forEach((url) => items.push({ url, id }));
  }
  return items;
}

export function galleryOf(msgs: readonly Pick<WebMsg, 'id' | 'body'>[]): string[] {
  return galleryItems(msgs).map((item) => item.url);
}
