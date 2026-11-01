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

/** 会话画廊：图片消息与正文图片的原图，按时间从早到晚；msgs 为从新到旧 */
export function galleryOf(msgs: readonly WebMsg[]): string[] {
  const urls: string[] = [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const { body } = msgs[i];
    if (body.kind === 'image') urls.push(body.url);
    else if (body.kind === 'rich') blockImages(body.blocks, urls);
  }
  return urls;
}
