import type { ChatMessage } from '../../../packages/chat-ui/src';

/** chat-lab 假数据：确定性生成，同一参数每次相同，便于前后对比录屏 */

export interface LabMessage {
  text: string;
  /** 图片消息：尺寸来自消息元数据，加载前就按它占位 */
  image?: { width: number; height: number };
  /** 引用的消息 id */
  quoteId?: string;
}

export type LabChatMessage = ChatMessage<LabMessage>;

export const ME = 'me';
export const PEER = 'peer';

const PHRASES = [
  '好的',
  '收到，我看一下',
  '这个需求下周一之前能出方案吗？',
  '已经提交了，麻烦帮忙看看有没有问题。',
  '我这边测试通过了，接口返回的数据结构和文档一致，可以合并。',
  '明天上午十点开会，议题是新版本的发布计划，相关同学提前准备一下各自负责模块的进度和风险。',
  '👍',
  '图在附件里',
  '晚点回你',
  '刚才那个问题定位到了：是缓存没刷新导致的，重新登录一次就好，后面我加个版本号让它自动失效。',
];

// 整数哈希，保证同一下标得到同样的内容；不用线性同余取模，它的低位有短周期，
// 列表会变成周期性排版，录像位移分析会把它误认成另一个位移
function pick(i: number, n: number) {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) % n;
}

/** 生成 count 条历史消息，倒序（下标 0 最新），最新一条时间为 now */
export function makeHistory(count: number, now: number): LabChatMessage[] {
  const list: LabChatMessage[] = [];
  let t = now;
  for (let i = 0; i < count; i++) {
    const id = `m${count - i}`;
    const data: LabMessage = { text: PHRASES[pick(i, PHRASES.length)] };
    if (i % 23 === 7) data.image = { width: 1200, height: pick(i, 2) ? 900 : 1600 };
    if (i % 31 === 11 && i + 150 < count) data.quoteId = `m${count - i - 150}`;
    list.push({ id, createdAt: t, authorId: pick(i + 3, 3) === 0 ? ME : PEER, data });
    // 间隔几分钟到大半天，保证跨天出现日期分隔
    t -= (pick(i + 7, 40) + 1) * 15 * 60 * 1000;
  }
  return list;
}

let seq = 0;
export function makeIncoming(text: string, authorId = PEER, data?: Partial<LabMessage>): LabChatMessage {
  seq += 1;
  return { id: `new${seq}`, createdAt: Date.now(), authorId, data: { text, ...data } };
}
