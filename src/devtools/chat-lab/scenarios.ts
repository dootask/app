import type { ChatController, ChatViewHandle } from '../../../packages/chat-ui/src';

import type { LabChatMessage } from './fakeData';
import type { Direction, ProbeExpect, TrackIds } from './probe';

/** chat-lab 场景：对应 plan.md「列表稳定」的 9 项验收 */

export interface LabApi {
  chat: ChatViewHandle;
  controller: ChatController;
  /** 当前显示的消息（倒序） */
  messages: () => readonly LabChatMessage[];
  push: (text: string, opts?: { own?: boolean }) => LabChatMessage;
  /** 让某条消息的文字在 ms 内逐步变长（模拟 AI 流式回复） */
  stream: (id: string, text: string, ms: number) => void;
  jumpTo: (id: string) => void;
}

export interface Step {
  name: string;
  /** 本步跟踪哪些行；不传沿用上一步 */
  track?: (api: LabApi) => TrackIds;
  run?: (api: LabApi) => void;
  /** 录制时长 ms */
  duration: number;
  /** 不传则只执行、不录制（用于摆位置） */
  expect?: ProbeExpect;
  /** 录像里列表内容区的运动方向（像素级裁决，见 scripts/chat-lab/analyze-video.py） */
  video?: Direction;
}

export interface Scenario {
  title: string;
  /** 历史消息总数与首屏加载条数 */
  total: number;
  initial: number;
  /** 首屏就开始录制（首屏进入场景）；默认跟踪最新一条 */
  mount?: { anchor?: string; duration: number; expect: ProbeExpect; video?: Direction };
  /** 图片晚加载的延迟 ms；不传则立即显示 */
  imageDelay?: number;
  steps: Step[];
}

const newestId = (api: LabApi) => api.messages()[0]?.id;
const atBottom: ProbeExpect = { series: { newestBottom: 'none' }, settleAtBottom: true };
const kbUp: ProbeExpect = { series: { newestBottom: 'up', composerTop: 'up' }, lockGap: true };
const kbDown: ProbeExpect = { series: { newestBottom: 'down', composerTop: 'down' }, lockGap: true };
const still: ProbeExpect = { series: { newestBottom: 'none', composerTop: 'none' }, lockGap: true };
// 键盘与面板互切：面板高度固定，与键盘高度不必一致，允许按高度差单向移动，但列表须与输入栏同步、中途不能回弹。
// 录像不裁决（录像只认上、下、静止，方向随设备键盘高度而定）
const swap: ProbeExpect = { series: { newestBottom: 'oneway', composerTop: 'oneway' }, lockGap: true };
// 插入消息的步骤：Android 上 maintainVisibleContentPosition 的滚动补偿在原生层完成，影子树晚几帧同步，
// measure() 量列表行会得到画面上不存在的回跳，所以内容运动只看录像（video 字段），探针只要求输入栏不动
const insertStill: ProbeExpect = { series: { composerTop: 'none' } };

export const scenarios: Record<string, Scenario> = {
  'first-long': {
    title: '首屏 · 长会话',
    total: 400,
    initial: 40,
    mount: { duration: 1500, expect: { series: { newestBottom: 'none' } }, video: 'none' },
    steps: [],
  },
  'first-short': {
    title: '首屏 · 短会话',
    total: 3,
    initial: 3,
    mount: { duration: 1500, expect: { series: { newestBottom: 'none' } }, video: 'none' },
    steps: [],
  },
  keyboard: {
    title: '键盘弹出 / 收起 / 下拉收起',
    total: 400,
    initial: 40,
    steps: [
      { name: 'focus', track: (api) => ({ newest: newestId(api) }), run: (api) => api.controller.focusInput(), duration: 1500, expect: kbUp, video: 'up' },
      { name: 'dismiss', run: (api) => api.controller.dismiss(), duration: 900, expect: kbDown, video: 'down' },
      { name: 'refocus', run: (api) => api.controller.focusInput(), duration: 900 },
      // 本步期间由外部 adb input swipe 在列表上向下拖：手指先拖动列表，碰到键盘后键盘跟手收起，
      // 列表同时在滚动，所以不要求与输入栏同步，只要求二者都只向下
      { name: 'swipe', duration: 2500, expect: { series: { newestBottom: 'down', composerTop: 'down' } }, video: 'down' },
    ],
  },
  panels: {
    title: '键盘 / 表情 / 加号互切',
    total: 400,
    initial: 40,
    steps: [
      { name: 'focus', track: (api) => ({ newest: newestId(api) }), run: (api) => api.controller.focusInput(), duration: 900 },
      { name: 'kb-emoji', run: (api) => api.controller.togglePanel('emoji'), duration: 900, expect: swap },
      { name: 'emoji-plus', run: (api) => api.controller.togglePanel('plus'), duration: 900, expect: still, video: 'none' },
      { name: 'plus-kb', run: (api) => api.controller.focusInput(), duration: 900, expect: swap },
      { name: 'kb-plus', run: (api) => api.controller.togglePanel('plus'), duration: 900, expect: swap },
      { name: 'plus-emoji', run: (api) => api.controller.togglePanel('emoji'), duration: 900, expect: still, video: 'none' },
      { name: 'emoji-kb', run: (api) => api.controller.togglePanel('emoji'), duration: 900, expect: swap },
      { name: 'dismiss', run: (api) => api.controller.dismiss(), duration: 900, expect: kbDown, video: 'down' },
    ],
  },
  'panels-nokb': {
    title: '无键盘开关面板',
    total: 400,
    initial: 40,
    steps: [
      { name: 'open-emoji', track: (api) => ({ newest: newestId(api) }), run: (api) => api.controller.togglePanel('emoji'), duration: 700, expect: kbUp, video: 'up' },
      { name: 'close-emoji', run: (api) => api.controller.closePanel(), duration: 700, expect: kbDown, video: 'down' },
      { name: 'open-plus', run: (api) => api.controller.togglePanel('plus'), duration: 700, expect: kbUp, video: 'up' },
      { name: 'plus-emoji', run: (api) => api.controller.togglePanel('emoji'), duration: 700, expect: still, video: 'none' },
      { name: 'close', run: (api) => api.controller.closePanel(), duration: 700, expect: kbDown, video: 'down' },
    ],
  },
  incoming: {
    title: '在底部收到新消息 / 流式变长',
    total: 400,
    initial: 40,
    steps: [
      {
        name: 'receive',
        track: (api) => ({ anchor: newestId(api) }),
        run: (api) => api.push('新来的一条消息'),
        duration: 900,
        expect: insertStill,
        video: 'up',
      },
      {
        name: 'send-own',
        track: (api) => ({ anchor: newestId(api) }),
        run: (api) => api.push('我发的一条', { own: true }),
        duration: 900,
        expect: insertStill,
        video: 'up',
      },
      {
        name: 'stream',
        run: (api) => {
          const msg = api.push('');
          api.stream(msg.id, 'AI 回复：这是一段逐字出现的长回复，用来验证消息在底部持续变高时，最新一行的底边始终贴着输入栏，上面的内容平滑上移，不会回跳或抖动。'.repeat(2), 2500);
        },
        duration: 3200,
        expect: insertStill,
        video: 'up',
      },
      { name: 'stream-settle', track: (api) => ({ newest: newestId(api) }), duration: 400, expect: atBottom, video: 'none' },
    ],
  },
  earlier: {
    title: '加载更早的消息',
    total: 400,
    initial: 40,
    steps: [
      { name: 'to-top', run: (api) => api.chat.scrollToMessage(api.messages()[api.messages().length - 3].id), duration: 1000 },
      // 滚到顶触发加载，假数据 1500ms 后返回；锚定视口里的那一条
      {
        name: 'append',
        track: (api) => ({ anchor: api.messages()[api.messages().length - 3].id }),
        duration: 2500,
        expect: { series: { anchorTop: 'none' } },
        video: 'none',
      },
    ],
  },
  'history-incoming': {
    title: '停在历史位置收到新消息',
    total: 400,
    initial: 40,
    steps: [
      { name: 'to-history', run: (api) => api.chat.scrollToMessage(api.messages()[20].id), duration: 1500 },
      {
        name: 'receive',
        track: (api) => ({ anchor: api.messages()[20].id }),
        run: (api) => {
          api.push('历史位置时来的新消息 1');
          setTimeout(() => api.push('历史位置时来的新消息 2'), 300);
        },
        duration: 1200,
        expect: insertStill,
        video: 'none',
      },
    ],
  },
  jump: {
    title: '跳转引用消息后回到底部',
    total: 400,
    initial: 40,
    steps: [
      // 跳到当前窗口之外的一条：替换为它附近的一页后定位并闪烁
      { name: 'jump', run: (api) => api.jumpTo('m200'), duration: 2500 },
      {
        name: 'back',
        run: (api) => api.chat.scrollToBottom(),
        duration: 2000,
      },
      // 录满一个分页加载周期（LabScreen 的 LOAD_DELAY），回到最新前发出的加载请求若迟到落地导致位移，这里能抓到
      { name: 'settle', track: (api) => ({ newest: newestId(api) }), duration: 1800, expect: atBottom, video: 'none' },
    ],
  },
  'jump-newer': {
    title: '跳转后加载更新的消息',
    total: 400,
    initial: 40,
    steps: [
      // 跳转换成同样条数的一页（列表须换新，否则之后在下标 0 插入时认不出插入、保持位置失效）
      { name: 'jump', run: (api) => api.jumpTo('m200'), duration: 2500 },
      { name: 'to-newer', run: (api) => api.chat.scrollToMessage(api.messages()[2].id), duration: 300 },
      // 定位停下后补查边缘触发加载，假数据 1500ms 后在下标 0 插入一页；锚定视口里的那一条
      {
        name: 'prepend',
        track: (api) => ({ anchor: api.messages()[2].id }),
        duration: 3000,
        expect: insertStill,
        video: 'none',
      },
    ],
  },
  image: {
    title: '图片晚加载',
    total: 30,
    initial: 30,
    imageDelay: 1200,
    // m23 是图片消息（见 fakeData），首屏可见
    mount: { anchor: 'm23', duration: 2500, expect: { series: { newestBottom: 'none', anchorTop: 'none', anchorBottom: 'none' } }, video: 'none' },
    steps: [],
  },
};
