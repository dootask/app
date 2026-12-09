import { Check, ExternalLink, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { showToast } from '../../bridge/modules/eeui/ToastHost';
import { showActionSheet, type MenuItem } from '../../ui/ActionSheet';
import { UserAvatar } from '../../ui/Avatar';
import { BottomSheet, SheetScrollView } from '../../ui/BottomSheet';
import { DateTimePicker } from '../../ui/DateTimePicker';
import { Icon } from '../../ui/Icon';
import { t } from '../../ui/i18n';
import { showInputSheet } from '../../ui/InputSheet';
import { SheetAction, sheetForm } from '../../ui/SheetForm';
import { radius, spacing, typography, type Colors } from '../../ui/tokens';
import type { WebMember, WebUser } from '../dialog/message/types';
import { MemberPicker } from '../dialog/TodoSetSheet';
import { taskApi, type CustomField, type CustomFieldOption } from './api';

export const CUSTOM_FIELD_TEXTS = [
  '自定义字段', '是', '否', '未设置', '请输入', '请输入数字', '请选择', '清除', '确定', '加载失败',
  '字段「(*)」为必填项', '字段「(*)」必须为数字', '字段「(*)」不能小于(*)', '字段「(*)」不能大于(*)',
  '字段「(*)」请输入有效的 http(s) 链接', '最多只能选择(*)个', '请填写必填字段「(*)」',
] as const;

const LINE = 26;
const USER_FIELD_LIMIT = 20;

/** 选人器（含全员范围）已加载过的用户缓存，避免新选出的非项目成员在界面回退成 #id */
const resolvedUsers: Record<number, WebUser> = {};

export function getCachedCustomFieldUser(userid: number): WebUser | undefined {
  return resolvedUsers[userid];
}

function cacheMembers(list: WebMember[]) {
  for (const item of list) {
    resolvedUsers[item.userid] = item;
  }
}

export function isCustomFieldEmpty(field: Pick<CustomField, 'type'>, value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (field.type === 'checkbox') return false;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export function satisfiesCustomFieldRequired(field: Pick<CustomField, 'type' | 'required'>, value: unknown): boolean {
  if (!field.required) return true;
  if (field.type === 'checkbox') return value === true;
  return !isCustomFieldEmpty(field, value);
}

export function resolveCustomFieldOptions(field: Pick<CustomField, 'type' | 'config'>, value: unknown): CustomFieldOption[] {
  if (field.type !== 'select' && field.type !== 'multi_select') return [];
  const options = field.config?.options ?? [];
  const ids = Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
  return ids.map((id) => options.find((opt) => opt.id === id)).filter((opt): opt is CustomFieldOption => !!opt);
}

export function formatCustomFieldNumber(field: Pick<CustomField, 'config'>, value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  const precision = field.config?.precision ?? 0;
  const text = precision > 0 ? num.toFixed(precision) : String(num);
  const unit = field.config?.unit?.trim() ?? '';
  if (!unit) return text;
  return field.config?.unit_position === 'prefix' ? `${unit}${text}` : `${text}${unit}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDateValue(date: Date, includeTime: boolean): string {
  const day = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  return includeTime ? `${day} ${pad2(date.getHours())}:${pad2(date.getMinutes())}` : day;
}

function parseDateValue(value: unknown): Date {
  if (typeof value === 'string' && value.trim()) {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(value.trim());
    if (match) {
      return new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        match[4] ? Number(match[4]) : 9,
        match[5] ? Number(match[5]) : 0,
      );
    }
  }
  return new Date();
}

function isDarkHex(hex: string): boolean {
  const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!match) return true;
  const r = parseInt(match[1], 16);
  const g = parseInt(match[2], 16);
  const b = parseInt(match[3], 16);
  return ((r * 299 + g * 587 + b * 114) >> 10) < 128;
}

/**
 * 原生自定义字段值展示（详情属性行、新建表单、跨项目移动共用）
 */
export function CustomFieldValue({ field, value, users, colors, align = 'left', placeholder, openUrl = false }: {
  field: CustomField;
  value: unknown;
  users: Record<number, WebUser>;
  colors: Colors;
  align?: 'left' | 'right';
  placeholder?: string;
  /** 只读模式下整段链接可直接点击打开；可编辑模式仅外链图标可点开，文字区域交给外层行编辑 */
  openUrl?: boolean;
}) {
  const empty = isCustomFieldEmpty(field, value);
  const textAlign = align === 'right' ? styles.rightText : undefined;

  if (empty) {
    return (
      <Text style={[typography.callout, styles.valueText, textAlign, { color: colors.text4 }]} numberOfLines={1}>
        {placeholder ?? t('未设置')}
      </Text>
    );
  }

  if (field.type === 'select' || field.type === 'multi_select') {
    const options = resolveCustomFieldOptions(field, value);
    if (options.length === 0) {
      return <Text style={[typography.callout, styles.valueText, textAlign, { color: colors.text4 }]}>{placeholder ?? t('未设置')}</Text>;
    }
    return (
      <View style={[styles.pills, align === 'right' && styles.pillsRight]}>
        {options.map((opt) => {
          const bg = opt.color || colors.fill;
          const fg = opt.color ? (isDarkHex(opt.color) ? '#FFFFFF' : '#111827') : colors.text;
          return (
            <View key={opt.id} style={[styles.optionPill, { backgroundColor: bg }]}>
              <Text style={[typography.caption, { color: fg }]} numberOfLines={1}>{opt.label}</Text>
            </View>
          );
        })}
      </View>
    );
  }

  if (field.type === 'number') {
    return (
      <Text style={[typography.callout, styles.valueText, textAlign, { color: colors.text }]} numberOfLines={1}>
        {formatCustomFieldNumber(field, value)}
      </Text>
    );
  }

  if (field.type === 'checkbox') {
    const checked = value === true;
    return (
      <View style={[styles.inline, align === 'right' && styles.inlineRight]}>
        {checked && <Icon icon={Check} color={colors.primary} size={15} />}
        <Text style={[typography.callout, styles.valueText, { color: checked ? colors.primaryText : colors.text3 }]}>
          {checked ? t('是') : t('否')}
        </Text>
      </View>
    );
  }

  if (field.type === 'url') {
    const url = String(value);
    const open = () => { Linking.openURL(url).catch(() => {}); };
    if (openUrl) {
      return (
        <Pressable onPress={open} style={[styles.inline, align === 'right' && styles.inlineRight]}>
          <Text style={[typography.callout, styles.valueText, styles.urlText, textAlign, { color: colors.link }]} numberOfLines={1}>
            {url}
          </Text>
          <Icon icon={ExternalLink} color={colors.link} size={14} />
        </Pressable>
      );
    }
    return (
      <View style={[styles.inline, align === 'right' && styles.inlineRight]}>
        <Text style={[typography.callout, styles.valueText, styles.urlText, textAlign, { color: colors.link }]} numberOfLines={1}>
          {url}
        </Text>
        <Pressable hitSlop={8} onPress={open}>
          <Icon icon={ExternalLink} color={colors.link} size={14} />
        </Pressable>
      </View>
    );
  }

  if (field.type === 'user') {
    const ids = (Array.isArray(value) ? value : [value]).map(Number).filter((id) => id > 0);
    const shown = ids.length === 1 ? ids : ids.slice(0, 5);
    return (
      <View style={[styles.inline, align === 'right' && styles.inlineRight]}>
        {shown.map((userid) => {
          const user = users[userid] ?? resolvedUsers[userid];
          return <UserAvatar key={userid} uri={user?.userimg} name={user?.nickname ?? ''} size={24} />;
        })}
        {ids.length === 1 && (
          <Text style={[typography.callout, styles.userName, { color: colors.text }]} numberOfLines={1}>
            {(users[ids[0]] ?? resolvedUsers[ids[0]])?.nickname || `#${ids[0]}`}
          </Text>
        )}
        {ids.length > shown.length && (
          <Text style={[typography.footnote, { color: colors.text3 }]}>{`+${ids.length - shown.length}`}</Text>
        )}
      </View>
    );
  }

  return (
    <Text style={[typography.callout, styles.valueText, textAlign, { color: colors.text }]} numberOfLines={field.type === 'textarea' ? 4 : 2}>
      {String(value)}
    </Text>
  );
}

type ActiveEditor =
  | { kind: 'multi_select'; field: CustomField; value: string[]; onSave: (next: unknown) => Promise<unknown> }
  | { kind: 'date'; field: CustomField; value: Date; hasValue: boolean; onSave: (next: unknown) => Promise<unknown> }
  | { kind: 'user'; field: CustomField; value: number[]; projectId: number; members?: WebMember[]; onSave: (next: unknown) => Promise<unknown> };

/**
 * 通用自定义字段编辑器 Hook：支持全部 9 种字段类型
 * - edit(field, value, onSave, options)：唤起对应原生编辑器，确认后回调 onSave(nextValue)
 * - sheets：需要渲染在页面顶层 / BottomSheet overlay 中的弹窗节点
 */
export function useCustomFieldEditor({ language, colors }: { language: string; colors: Colors }) {
  const [active, setActive] = useState<ActiveEditor | null>(null);

  const edit = useCallback((
    field: CustomField,
    currentValue: unknown,
    onSave: (next: unknown) => Promise<unknown>,
    options?: { projectId?: number; members?: WebMember[] },
  ) => {
    // API 错误提示由调用方（如 TaskProps.save）统一处理；在 InputSheet 内静默透传空错误避免重复弹 toast
    const commit = (next: unknown) => onSave(next);
    const commitInInput = (next: unknown) => onSave(next).catch(() => Promise.reject(new Error('')));

    if (field.type === 'checkbox') {
      const next = currentValue !== true;
      if (!satisfiesCustomFieldRequired(field, next)) {
        showToast({ message: t('字段「(*)」为必填项', field.name), type: 'error' });
        return;
      }
      commit(next).catch(() => {});
      return;
    }

    if (field.type === 'text' || field.type === 'textarea' || field.type === 'url') {
      showInputSheet({
        title: field.name,
        value: currentValue === null || currentValue === undefined ? '' : String(currentValue),
        placeholder: field.config?.placeholder || (field.type === 'url' ? 'https://' : t('请输入')),
        multiline: field.type === 'textarea',
        maxLength: field.type === 'url' ? 1000 : (field.config?.max_length ?? (field.type === 'textarea' ? 2000 : 200)),
        keyboardType: field.type === 'url' ? 'url' : 'default',
        onOk: (raw) => {
          const val = raw.trim();
          if (!val) {
            if (field.required) return Promise.reject(new Error(t('字段「(*)」为必填项', field.name)));
            return commitInInput(null);
          }
          if (field.type === 'url' && !/^https?:\/\/\S+$/i.test(val)) {
            return Promise.reject(new Error(t('字段「(*)」请输入有效的 http(s) 链接', field.name)));
          }
          return commitInInput(val);
        },
      });
      return;
    }

    if (field.type === 'number') {
      const precision = field.config?.precision ?? 0;
      showInputSheet({
        title: field.config?.unit ? `${field.name} (${field.config.unit})` : field.name,
        value: currentValue === null || currentValue === undefined || currentValue === '' ? '' : String(currentValue),
        placeholder: t('请输入数字'),
        keyboardType: precision > 0 ? 'decimal-pad' : 'numeric',
        onOk: (raw) => {
          const str = raw.trim();
          if (!str) {
            if (field.required) return Promise.reject(new Error(t('字段「(*)」为必填项', field.name)));
            return commitInInput(null);
          }
          const num = Number(str);
          if (Number.isNaN(num)) {
            return Promise.reject(new Error(t('字段「(*)」必须为数字', field.name)));
          }
          const rounded = Number(num.toFixed(precision));
          if (field.config?.min !== undefined && field.config.min !== null && rounded < field.config.min) {
            return Promise.reject(new Error(t('字段「(*)」不能小于(*)', field.name, field.config.min)));
          }
          if (field.config?.max !== undefined && field.config.max !== null && rounded > field.config.max) {
            return Promise.reject(new Error(t('字段「(*)」不能大于(*)', field.name, field.config.max)));
          }
          return commitInInput(rounded);
        },
      });
      return;
    }

    if (field.type === 'select') {
      const current = currentValue ? String(currentValue) : '';
      const opts = field.config?.options ?? [];
      const items: MenuItem[] = opts.map((opt) => ({
        key: opt.id,
        label: opt.label,
        dot: opt.color || undefined,
        checked: opt.id === current,
        onPress: () => {
          if (opt.id !== current) commit(opt.id).catch(() => {});
        },
      }));
      const groups: MenuItem[][] = [items];
      if (!field.required && current) {
        groups.push([{
          key: '__clear',
          label: t('清除'),
          icon: Trash2,
          danger: true,
          onPress: () => { commit(null).catch(() => {}); },
        }]);
      }
      showActionSheet({ title: field.name, groups });
      return;
    }

    if (field.type === 'multi_select') {
      const selected = Array.isArray(currentValue) ? currentValue.map(String) : [];
      setActive({ kind: 'multi_select', field, value: selected, onSave: commit });
      return;
    }

    if (field.type === 'date') {
      setActive({
        kind: 'date',
        field,
        value: parseDateValue(currentValue),
        hasValue: typeof currentValue === 'string' && currentValue.trim() !== '',
        onSave: commit,
      });
      return;
    }

    if (field.type === 'user') {
      const selected = Array.isArray(currentValue) ? currentValue.map(Number).filter((id) => id > 0) : [];
      setActive({
        kind: 'user',
        field,
        value: selected,
        projectId: options?.projectId ?? 0,
        members: options?.members,
        onSave: commit,
      });
    }
  }, []);

  const close = () => setActive(null);

  let sheets: ReactNode = null;
  if (active?.kind === 'multi_select') {
    sheets = (
      <MultiSelectFieldSheet
        field={active.field}
        initial={active.value}
        colors={colors}
        onSubmit={active.onSave}
        onClose={close}
      />
    );
  } else if (active?.kind === 'date') {
    sheets = (
      <DateFieldSheet
        field={active.field}
        initial={active.value}
        hasValue={active.hasValue}
        language={language}
        colors={colors}
        onSubmit={active.onSave}
        onClose={close}
      />
    );
  } else if (active?.kind === 'user') {
    sheets = (
      <UserFieldSheet
        field={active.field}
        initial={active.value}
        projectId={active.projectId}
        cachedMembers={active.members}
        colors={colors}
        onSubmit={active.onSave}
        onClose={close}
      />
    );
  }

  return { edit, sheets };
}

function MultiSelectFieldSheet({ field, initial, colors, onSubmit, onClose }: {
  field: CustomField;
  initial: string[];
  colors: Colors;
  onSubmit: (next: string[]) => Promise<unknown>;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(initial);
  const [saving, setSaving] = useState(false);
  const options = field.config?.options ?? [];
  const valid = !field.required || selected.length > 0;

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const submit = (close: () => void) => {
    setSaving(true);
    onSubmit(selected).then(close, () => {}).finally(() => setSaving(false));
  };

  return (
    <BottomSheet
      list
      title={field.name}
      onClose={onClose}
      right={({ close }) => <SheetAction label={t('确定')} disabled={!valid} busy={saving} colors={colors} onPress={() => submit(close)} />}
    >
      <SheetScrollView contentContainerStyle={sheetForm.body}>
        <View style={[sheetForm.inset, styles.optionCard, { backgroundColor: colors.surface }]}>
          {options.map((opt, idx) => {
            const checked = selected.includes(opt.id);
            return (
              <Pressable
                key={opt.id}
                onPress={() => toggle(opt.id)}
                style={({ pressed: down }) => [
                  styles.optionRow,
                  idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator },
                  down && { backgroundColor: colors.fillPressed },
                ]}
              >
                {!!opt.color && <View style={[styles.dot, { backgroundColor: opt.color }]} />}
                <Text style={[typography.callout, styles.optionLabel, { color: colors.text }]} numberOfLines={1}>{opt.label}</Text>
                {checked && <Icon icon={Check} color={colors.primary} size={18} />}
              </Pressable>
            );
          })}
        </View>
      </SheetScrollView>
    </BottomSheet>
  );
}

function DateFieldSheet({ field, initial, hasValue, language, colors, onSubmit, onClose }: {
  field: CustomField;
  initial: Date;
  hasValue: boolean;
  language: string;
  colors: Colors;
  onSubmit: (next: string | null) => Promise<unknown>;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<Date>(initial);
  const [saving, setSaving] = useState(false);
  const includeTime = !!field.config?.include_time;

  const submit = (close: () => void) => {
    setSaving(true);
    onSubmit(formatDateValue(picked, includeTime)).then(close, () => {}).finally(() => setSaving(false));
  };

  const clear = (close: () => void) => {
    setSaving(true);
    onSubmit(null).then(close, () => {}).finally(() => setSaving(false));
  };

  return (
    <BottomSheet
      title={field.name}
      onClose={onClose}
      right={({ close }) => <SheetAction label={t('确定')} busy={saving} colors={colors} onPress={() => submit(close)} />}
    >
      {({ close }) => (
        <View style={styles.dateBody}>
          <DateTimePicker date={picked} language={language} colors={colors} timePicker={includeTime} onChange={setPicked} />
          {!field.required && hasValue && (
            <Pressable
              disabled={saving}
              onPress={() => clear(close)}
              style={({ pressed: down }) => [styles.clearBtn, { borderColor: colors.separator }, down && { backgroundColor: colors.fillPressed }]}
            >
              <Text style={[typography.subhead, { color: colors.danger }]}>{t('清除')}</Text>
            </Pressable>
          )}
        </View>
      )}
    </BottomSheet>
  );
}

function UserFieldSheet({ field, initial, projectId, cachedMembers, colors, onSubmit, onClose }: {
  field: CustomField;
  initial: number[];
  projectId: number;
  cachedMembers?: WebMember[];
  colors: Colors;
  onSubmit: (next: number[]) => Promise<unknown>;
  onClose: () => void;
}) {
  const isAllScope = (field.config?.scope ?? 'project') === 'all';
  const [members, setMembers] = useState<WebMember[] | null>(!isAllScope && cachedMembers ? cachedMembers : null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<number[]>(initial);
  const [saving, setSaving] = useState(false);

  const single = !field.config?.multiple;
  const valid = !field.required || selected.length > 0;

  useEffect(() => {
    if (!isAllScope && cachedMembers) {
      cacheMembers(cachedMembers);
      return;
    }
    let alive = true;
    const req = isAllScope ? taskApi.allMembers() : taskApi.members(0, projectId);
    req.then(
      (list) => {
        if (!alive) return;
        cacheMembers(list);
        setMembers(list);
      },
      (err: unknown) => { if (alive) setError((err instanceof Error && err.message) || t('加载失败')); },
    );
    return () => { alive = false; };
  }, [isAllScope, projectId, cachedMembers, attempt]);

  const toggle = (userid: number) => {
    if (selected.includes(userid)) {
      setSelected(selected.filter((item) => item !== userid));
    } else if (single) {
      setSelected([userid]);
    } else if (selected.length >= USER_FIELD_LIMIT) {
      showToast({ message: t('最多只能选择(*)个', USER_FIELD_LIMIT), type: 'error' });
    } else {
      setSelected([...selected, userid]);
    }
  };

  const submit = (close: () => void) => {
    setSaving(true);
    onSubmit(selected).then(close, () => {}).finally(() => setSaving(false));
  };

  return (
    <MemberPicker
      title={field.name}
      standalone
      members={members}
      failed={error !== null}
      error={error ?? undefined}
      onRetry={() => { setError(null); setAttempt((n) => n + 1); }}
      selected={selected}
      colors={colors}
      onToggle={toggle}
      onBack={onClose}
      right={({ close }) => <SheetAction label={t('确定')} disabled={!valid} busy={saving} colors={colors} onPress={() => submit(close)} />}
    />
  );
}

const styles = StyleSheet.create({
  valueText: { paddingVertical: (LINE - (typography.callout.lineHeight ?? LINE)) / 2 },
  rightText: { textAlign: 'right' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingVertical: (LINE - 20) / 2 },
  pillsRight: { justifyContent: 'flex-end' },
  optionPill: { height: 20, borderRadius: radius.pill, paddingHorizontal: spacing.sm, justifyContent: 'center', maxWidth: 180 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: LINE, flexShrink: 1 },
  inlineRight: { justifyContent: 'flex-end' },
  urlText: { flexShrink: 1 },
  userName: { flexShrink: 1, marginLeft: spacing.xs },
  optionCard: { borderRadius: radius.card, overflow: 'hidden' },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, minHeight: 46 },
  optionLabel: { flex: 1 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dateBody: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, gap: spacing.md },
  clearBtn: { alignItems: 'center', justifyContent: 'center', height: 42, borderRadius: radius.block, borderWidth: 1 },
});
