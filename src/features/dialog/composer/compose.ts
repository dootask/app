/**
 * 输入栏内容：纯文本 + mentions（@成员、#任务、~文件、%报告 的 id）
 * mention 在文本里是「符号 + 名称」，mentions 按出现顺序排列；网页端按同样的顺序认领后转成 mention 标签（utils/sharedWebViewCompose.js）
 */

export type MentionChar = '@' | '#' | '~' | '%';
/** 输入后弹出候选的符号：mention 的符号，加上 / 快捷菜单 */
export type PickerChar = MentionChar | '/';

export interface Mention {
  char: MentionChar;
  /** @ 的 0 为所有人 */
  id: number;
  name: string;
}

export interface ComposeValue {
  text: string;
  mentions: Mention[];
  /** 全屏编辑器写的带格式内容（网页输入框格式），有它时以它为准，text 与 mentions 只是它的纯文本 */
  html?: string;
}

export const EMPTY_COMPOSE: ComposeValue = { text: '', mentions: [] };

interface Claimed {
  start: number;
  end: number;
  mention: Mention;
}

/** 按顺序在文本里认领每个 mention 的位置，认领不到的丢弃 */
function claim(text: string, mentions: Mention[]): Claimed[] {
  const claimed: Claimed[] = [];
  let cursor = 0;
  for (const mention of mentions) {
    const token = mention.char + mention.name;
    const start = text.indexOf(token, cursor);
    if (start < 0) continue;
    claimed.push({ start, end: start + token.length, mention });
    cursor = start + token.length;
  }
  return claimed;
}

/**
 * 输入框文字变化后的内容与光标位置
 * 删除碰到 mention 时整个删掉；在 mention 中间插入文字时它变回普通文字
 */
export function applyTextChange(prev: ComposeValue, text: string): { value: ComposeValue; cursor: number } {
  const old = prev.text;
  let head = 0;
  const maxHead = Math.min(old.length, text.length);
  while (head < maxHead && old[head] === text[head]) head++;
  let tail = 0;
  const maxTail = Math.min(old.length, text.length) - head;
  while (tail < maxTail && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
  const removedEnd = old.length - tail;
  const inserted = text.length - tail > head;

  const claimed = claim(old, prev.mentions);
  const hit = claimed.filter((c) => (removedEnd > head ? c.start < removedEnd && c.end > head : c.start < head && c.end > head));
  const kept = claimed.filter((c) => !hit.includes(c)).map((c) => c.mention);

  if (hit.length > 0 && !inserted) {
    const start = Math.min(head, ...hit.map((c) => c.start));
    const end = Math.max(removedEnd, ...hit.map((c) => c.end));
    const next = old.slice(0, start) + old.slice(end);
    return { value: { text: next, mentions: claim(next, kept).map((c) => c.mention) }, cursor: start };
  }
  return { value: { text, mentions: claim(text, kept).map((c) => c.mention) }, cursor: text.length - tail };
}

/** 光标前正在输入的候选查询：符号在开头或空白之后、不属于已有的 mention，到光标之间没有空白 */
export function mentionQuery(value: ComposeValue, cursor: number, chars: readonly PickerChar[]): { start: number; char: PickerChar; query: string } | null {
  const before = value.text.slice(0, cursor);
  const start = Math.max(...chars.map((char) => before.lastIndexOf(char)));
  if (start < 0 || (start > 0 && !/\s/.test(before[start - 1]))) return null;
  const query = before.slice(start + 1);
  if (/\s/.test(query) || query.length > 20) return null;
  if (claim(value.text, value.mentions).some((c) => c.start === start)) return null;
  return { start, char: before[start] as PickerChar, query };
}

/** 内容只有这一个 @ 时（回复自动加的）去掉它，否则原样返回 */
export function dropLoneMention(value: ComposeValue, userid: number): ComposeValue {
  const [only] = value.mentions;
  const lone = value.mentions.length === 1 && only.char === '@' && only.id === userid && value.text.trim() === only.char + only.name;
  return lone ? EMPTY_COMPOSE : value;
}

/** 用选中的 mention 替换 [start, end) 的查询文字，后面补一个空格 */
export function insertMention(value: ComposeValue, start: number, end: number, mention: Mention): { value: ComposeValue; cursor: number } {
  const token = `${mention.char}${mention.name} `;
  const text = value.text.slice(0, start) + token + value.text.slice(end);
  const shift = token.length - (end - start);
  const ordered = claim(value.text, value.mentions)
    .map((c) => ({ at: c.start < start ? c.start : c.start + shift, mention: c.mention }))
    .concat({ at: start, mention })
    .sort((a, b) => a.at - b.at)
    .map((c) => c.mention);
  return { value: { text, mentions: claim(text, ordered).map((c) => c.mention) }, cursor: start + token.length };
}

/** 按 mention 切分文字，供输入框高亮 */
export function composeSegments(value: ComposeValue): { text: string; mention: boolean }[] {
  const segments: { text: string; mention: boolean }[] = [];
  let pos = 0;
  for (const c of claim(value.text, value.mentions)) {
    if (c.start > pos) segments.push({ text: value.text.slice(pos, c.start), mention: false });
    segments.push({ text: value.text.slice(c.start, c.end), mention: true });
    pos = c.end;
  }
  if (pos < value.text.length) segments.push({ text: value.text.slice(pos), mention: false });
  return segments;
}

export function sameCompose(a: ComposeValue, b: ComposeValue): boolean {
  return a.text === b.text && a.html === b.html && JSON.stringify(a.mentions) === JSON.stringify(b.mentions);
}
