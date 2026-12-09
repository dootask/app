import { useEffect, useReducer, useSyncExternalStore } from 'react';

import { t } from '../../ui/i18n';
import type { Block, WebMember, WebUser } from '../dialog/message/types';
import { taskAddApi, taskApi, type AddPlace, type CustomField, type Priority, type TaskTemplate } from './api';
import { satisfiesCustomFieldRequired } from './CustomFieldEditors';
import { atTime } from './times';

/**
 * 新建任务的表单：半屏快速添加（TaskQuickAdd）与整页（/task-add）、描述编辑页（/task-content，id 为 0）共用一份，
 * 从半屏「展开」到整页时已填的内容原样带过去。每次 startTaskAdd 重新开始
 */

/** 打开时带入的内容（会话消息的正文，网页项目、日历等处「添加任务」给的项目 / 列表、时间、优先级） */
export interface AddPreset {
  name?: string;
  /** 描述 HTML */
  content?: string;
  projectId?: number;
  columnId?: number;
  /** 计划时间（毫秒），给了就不用优先级自带的时间 */
  start?: number;
  end?: number;
  /** 优先级的 level */
  priority?: number;
}

/** 任务名称最长 */
export const NAME_MAX = 255;

export interface AddInit {
  userId: number;
  self: WebUser[];
  defaultTime: [string, string];
  language: string;
  /** 能否用 AI 生成 */
  ai: boolean;
}

export interface DraftSubtask {
  key: number;
  name: string;
  owner: number;
  start: number;
  end: number;
}

export interface AddTemplates {
  projectId: number;
  list: TaskTemplate[];
  more: boolean;
  defaultId: number;
}

export interface AddForm {
  /** 默认值还没取到 / 取失败 */
  status: 'loading' | 'failed' | 'ready';
  /** 初始化失败时的原因（如登录失效），空串走默认「加载失败」 */
  error: string;
  init: AddInit | null;
  /** 没有可用的项目时为 null */
  place: AddPlace | null;
  name: string;
  /** 描述 HTML */
  content: string;
  /** 打开时带入的描述（如消息正文），改过才算有修改 */
  initialContent: string;
  members: { projectId: number; list: WebMember[] } | null;
  owners: number[];
  assists: number[];
  times: { start: number; end: number };
  priorities: Priority[];
  priority: Priority | null;
  /** 1 项目人员 / 2 任务人员 / 3 指定成员 */
  visibility: number;
  visibilityUsers: number[];
  subtasks: DraftSubtask[];
  templates: AddTemplates | null;
  templateId: number;
  /** 套用模板时的名称与描述：之后改过（且不为空）再换模板要先确认覆盖 */
  baseline: { name: string; content: string };
  /** 当前项目启用的自定义字段（含成员字段默认值涉及的用户信息） */
  customFields: { projectId: number; list: CustomField[]; users: WebUser[] } | null;
  /** 当前自定义字段填值（fieldId -> value） */
  customValues: Record<number, unknown>;
  /** 当前套用模板携带的自定义字段预设（解决模板与字段并行加载顺序问题） */
  templateCustomFields: Record<string, unknown> | null;
}

function blank(name: string, content: string): AddForm {
  return {
    status: 'loading', error: '', init: null, place: null, name, content, initialContent: content, members: null,
    owners: [], assists: [], times: { start: 0, end: 0 }, priorities: [], priority: null, visibility: 1, visibilityUsers: [],
    subtasks: [], templates: null, templateId: 0, baseline: { name: '', content: '' }, customFields: null, customValues: {},
    templateCustomFields: null,
  };
}

let form = blank('', '');
/** 第几次新建：之前那次的请求回来了不再写入 */
let session = 0;
let subtaskSeq = 0;
const listeners = new Set<() => void>();

function update(change: Partial<AddForm> | ((prev: AddForm) => Partial<AddForm>)) {
  form = { ...form, ...(typeof change === 'function' ? change(form) : change) };
  listeners.forEach((listener) => listener());
}

/** 只在还是同一次新建时执行 */
function current<T>(fn: (value: T) => void) {
  const id = session;
  return (value: T) => {
    if (id === session) fn(value);
  };
}

/** 优先级自带的计划时间：今天上班 → days 天后下班，0 天为不限时（同网页 choosePriority） */
function priorityTimes(priority: Priority, defaultTime: [string, string]) {
  if (priority.days <= 0) return { start: 0, end: 0 };
  const today = new Date();
  const last = new Date(today.getFullYear(), today.getMonth(), today.getDate() + priority.days);
  return { start: atTime(today, defaultTime[0]).getTime(), end: atTime(last, defaultTime[1]).getTime() };
}

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function resolveTemplateFieldValue(field: CustomField, raw: unknown): unknown {
  if (field.type === 'date' && raw === 'today') {
    const now = new Date();
    const day = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    return field.config?.include_time ? `${day} ${pad2(now.getHours())}:${pad2(now.getMinutes())}` : day;
  }
  return Array.isArray(raw) ? [...raw] : raw;
}

function mergeCustomDefaults(list: CustomField[], templateRaw: Record<string, unknown> | null): Record<number, unknown> {
  const next: Record<number, unknown> = {};
  for (const field of list) {
    const tplVal = templateRaw ? templateRaw[String(field.id)] : undefined;
    if (tplVal !== undefined && tplVal !== null && tplVal !== '') {
      next[field.id] = resolveTemplateFieldValue(field, tplVal);
    } else if (field.value !== null && field.value !== undefined) {
      next[field.id] = field.value;
    }
  }
  return next;
}

/** 换了项目：取新项目的成员（不在其中的人去掉）与模板（本项目有默认模板且表单还是空的就套用） */
function loadProject(projectId: number) {
  taskAddApi.members(projectId).then(current((list: WebMember[]) => {
    if (form.place?.projectId !== projectId) return;
    const inProject = (userid: number) => list.some((member) => member.userid === userid);
    update((prev) => ({
      members: { projectId, list },
      owners: prev.owners.filter(inProject),
      assists: prev.assists.filter(inProject),
      visibilityUsers: prev.visibilityUsers.filter(inProject),
      subtasks: prev.subtasks.map((item) => (item.owner && !inProject(item.owner) ? { ...item, owner: 0 } : item)),
    }));
  }), () => {});
  taskAddApi.templates(projectId).then(current((res: Omit<AddTemplates, 'projectId'>) => {
    if (form.place?.projectId !== projectId) return;
    update({ templates: { projectId, ...res } });
    const template = res.list.find((item) => item.id === res.defaultId);
    if (template && !form.name.trim() && !form.content) applyTemplate(template);
  }), () => {});
  taskAddApi.fields(projectId).then(current((res: { list: CustomField[]; users: WebUser[] }) => {
    if (form.place?.projectId !== projectId) return;
    update((prev) => ({
      customFields: { projectId, list: res.list, users: res.users },
      customValues: mergeCustomDefaults(res.list, prev.templateCustomFields),
    }));
  }), () => {});
}

function applyTemplate(template: TaskTemplate) {
  const tplCustom = template.customFields && typeof template.customFields === 'object' ? template.customFields : null;
  update((prev) => {
    const list = prev.place && prev.customFields?.projectId === prev.place.projectId ? prev.customFields.list : [];
    return {
      templateId: template.id,
      name: template.title,
      content: template.content,
      baseline: { name: template.title, content: template.content },
      templateCustomFields: tplCustom,
      ...(list.length > 0 ? { customValues: mergeCustomDefaults(list, tplCustom) } : {}),
    };
  });
}

/** 开始一次新建 */
export function startTaskAdd(preset: AddPreset = {}) {
  session += 1;
  form = blank(preset.name ?? '', preset.content ?? '');
  listeners.forEach((listener) => listener());
  const { projectId, columnId } = preset;
  Promise.all([taskAddApi.init({ projectId, columnId }), taskApi.priorities()]).then(current(([res, list]: [Awaited<ReturnType<typeof taskAddApi.init>>, Priority[]]) => {
    const priority = list.find((item) => item.level === preset.priority) ?? list.find((item) => item.isDefault) ?? list[0] ?? null;
    const times = preset.start && preset.end ? { start: preset.start, end: preset.end } : null;
    update({
      status: 'ready',
      error: '',
      init: { userId: res.userId, self: res.users, defaultTime: res.defaultTime, language: res.language, ai: res.ai },
      place: res.place,
      owners: [res.userId],
      priorities: list,
      priority,
      times: times ?? (priority ? priorityTimes(priority, res.defaultTime) : { start: 0, end: 0 }),
    });
    if (res.place) loadProject(res.place.projectId);
  }), current((err: unknown) => update({ status: 'failed', error: err instanceof Error ? err.message : '' })));
}

export const addForm = {
  get: () => form,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  update,
  applyTemplate,

  setPlace(place: AddPlace) {
    const changed = place.projectId !== form.place?.projectId;
    update(changed ? { place, customFields: null, customValues: {}, templateCustomFields: null } : { place });
    if (changed) loadProject(place.projectId);
  },

  setCustomField(fieldId: number, value: unknown) {
    update((prev) => ({ customValues: { ...prev.customValues, [fieldId]: value } }));
  },

  /** 负责人不再兼任协助人员；自己不是负责人且没有协助人员时，自己当协助人员（同网页） */
  setOwners(list: number[]) {
    const userId = form.init?.userId ?? 0;
    const rest = form.assists.filter((userid) => !list.includes(userid));
    update({ owners: list, assists: rest.length === 0 && userId && !list.includes(userId) ? [userId] : rest });
  },

  setAssists(list: number[]) {
    update((prev) => ({ assists: list, owners: prev.owners.filter((userid) => !list.includes(userid)) }));
  },

  /** 选优先级同时换成它自带的计划时间 */
  setPriority(priority: Priority) {
    if (!form.init) return;
    update({ priority, times: priorityTimes(priority, form.init.defaultTime) });
  },

  addSubtask(name: string) {
    if (!form.init) return;
    const owner = form.init.userId;
    update((prev) => ({ subtasks: [...prev.subtasks, { key: ++subtaskSeq, name, owner, start: 0, end: 0 }] }));
  },

  /** 套用 AI 生成的：有标题换名称、有描述换描述、有子任务换掉原有的（负责人为第一个负责人，没有时为自己，同网页） */
  applyAi({ title, content, subtasks }: { title: string; content: string; subtasks: string[] }) {
    if (!form.init) return;
    const owner = form.owners[0] ?? form.init.userId;
    update((prev) => ({
      ...title ? { name: title.slice(0, NAME_MAX) } : {},
      ...content ? { content } : {},
      ...subtasks.length > 0 ? { subtasks: subtasks.map((name) => ({ key: ++subtaskSeq, name, owner, start: 0, end: 0 })) } : {},
    }));
  },

  updateSubtask(key: number, change: Partial<DraftSubtask>) {
    update((prev) => ({ subtasks: prev.subtasks.map((item) => (item.key === key ? { ...item, ...change } : item)) }));
  },

  removeSubtask(key: number) {
    update((prev) => ({ subtasks: prev.subtasks.filter((item) => item.key !== key) }));
  },
};

export function useAddForm(): AddForm {
  return useSyncExternalStore(addForm.subscribe, addForm.get);
}

/** 最近取回的一段描述预览（打开前预取的，弹窗第一帧就能用） */
let lastPreview: { html: string; blocks: Block[] } | null = null;

function loadPreview(html: string) {
  return taskAddApi.preview(html).then((blocks) => {
    lastPreview = { html, blocks };
  });
}

/** 描述的预览块（与消息气泡同一套）：还没取回当前这段 HTML 的为 null */
export function useContentPreview(html: string): Block[] | null {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!html || lastPreview?.html === html) return undefined;
    let alive = true;
    loadPreview(html).then(() => alive && refresh(), () => {});
    return () => {
      alive = false;
    };
  }, [html]);
  return html && lastPreview?.html === html ? lastPreview.blocks : null;
}

/** 带格式的描述先取好预览再打开弹窗，免得弹出途中预览换掉加载圈、高度跳动；取不到也照常打开 */
export function preloadContentPreview(html: string): Promise<void> {
  if (!html || plainText(html) !== null) return Promise.resolve();
  return loadPreview(html).catch(() => {});
}

/** 填过东西（名称、改过描述、子任务），离开要先确认 */
export function isAddDirty(value: AddForm) {
  return !!value.name.trim() || value.content !== value.initialContent || value.subtasks.length > 0;
}

export function missingRequiredCustomField(value: AddForm): CustomField | null {
  if (!value.place || value.customFields?.projectId !== value.place.projectId) return null;
  return value.customFields.list.find((field) => !satisfiesCustomFieldRequired(field, value.customValues[field.id])) ?? null;
}

export function canSubmit(value: AddForm) {
  return !!value.place && !!value.name.trim();
}

/**
 * 提交：先校验自定义必填字段，再过负责人的时间冲突（checkConflicts 由界面列出来让用户决定，取消时 reject 空消息的 Error）
 * @returns 提示文字与新任务 id
 */
export function submitTaskAdd(checkConflicts: (owners: number[], start: number, end: number) => Promise<void>) {
  const value = form;
  const { place } = value;
  if (!place || !canSubmit(value)) return Promise.reject(new Error(''));
  const missing = missingRequiredCustomField(value);
  if (missing) return Promise.reject(new Error(t('请填写必填字段「(*)」', missing.name)));
  const fields = value.customFields?.projectId === place.projectId ? value.customFields.list : [];
  const customFields: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = value.customValues[field.id];
    if (raw !== undefined && raw !== null && raw !== '' && !(Array.isArray(raw) && raw.length === 0)) {
      customFields[String(field.id)] = raw;
    }
  }
  const conflicts = value.owners.length > 0 && value.times.start > 0
    ? checkConflicts(value.owners, value.times.start, value.times.end)
    : Promise.resolve();
  return conflicts.then(() => taskAddApi.submit({
    projectId: place.projectId,
    columnId: place.columnId,
    name: value.name.trim(),
    content: value.content,
    owners: value.owners,
    assists: value.assists,
    start: value.times.start,
    end: value.times.end,
    priority: value.priority?.level ?? 0,
    visibility: value.visibility,
    visibilityUsers: value.visibilityUsers,
    subtasks: value.subtasks.map(({ name, owner, start, end }) => ({ name, owner, start, end })),
    templateId: value.templateId,
    customFields: Object.keys(customFields).length > 0 ? customFields : undefined,
  }));
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const value = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isNaN(value) ? whole : String.fromCodePoint(value);
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/**
 * 描述能否当纯文本编辑：只有段落与换行（没有图片、格式、@ 等）时返回文字，否则为 null
 */
export function plainText(html: string): string | null {
  if (/<(?!\/?p>|br\s*\/?>)/i.test(html)) return null;
  const body = html.replace(/\r?\n/g, '').trim();
  const paragraphs = body.replace(/<p>/gi, '').split(/<\/p>/i);
  if (paragraphs.length > 1 && paragraphs[paragraphs.length - 1] === '') paragraphs.pop();
  return paragraphs
    .map((item) => (/^<br\s*\/?>$/i.test(item) ? '' : decodeEntities(item.replace(/<br\s*\/?>/gi, '\n'))))
    .join('\n');
}

/** 纯文本转成描述 HTML：每行一段，空行保留 */
export function plainHtml(text: string) {
  if (!text.trim()) return '';
  const escape = (line: string) => line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text.split('\n').map((line) => `<p>${line ? escape(line) : '<br>'}</p>`).join('');
}
