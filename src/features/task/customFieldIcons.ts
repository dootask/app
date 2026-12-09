/**
 * 任务自定义字段预设图标与按类型默认图标解析（React Native 端）
 * - 与后端 ProjectFieldValidator::ALLOWED_ICONS 及网页端 project/fields/icons.ts 保持一致
 */
import {
  AlignLeft,
  BadgeDollarSign,
  BarChart3,
  Bookmark,
  Briefcase,
  Bug,
  Building2,
  Calendar,
  CalendarClock,
  CircleDot,
  Clock,
  Code2,
  FileText,
  Flag,
  Flame,
  Gauge,
  Globe,
  Hash,
  Layers,
  Link2,
  ListChecks,
  Mail,
  MapPin,
  Milestone,
  Paperclip,
  Percent,
  Phone,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SquareCheck,
  Star,
  Tag,
  Type,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react-native';
import type { CustomField, CustomFieldConfig, CustomFieldType } from './api';

const FIELD_ICON_MAP: Readonly<Record<string, LucideIcon>> = {
  // 各字段类型语义默认图标
  type: Type,
  'align-left': AlignLeft,
  hash: Hash,
  'circle-dot': CircleDot,
  'list-checks': ListChecks,
  calendar: Calendar,
  'calendar-clock': CalendarClock,
  'user-round': UserRound,
  'square-check': SquareCheck,
  'link-2': Link2,
  // 常用业务扩展图标
  'sliders-horizontal': SlidersHorizontal,
  'file-text': FileText,
  tag: Tag,
  bookmark: Bookmark,
  flag: Flag,
  star: Star,
  sparkles: Sparkles,
  flame: Flame,
  'badge-dollar-sign': BadgeDollarSign,
  percent: Percent,
  gauge: Gauge,
  'bar-chart-3': BarChart3,
  clock: Clock,
  milestone: Milestone,
  layers: Layers,
  'shield-check': ShieldCheck,
  bug: Bug,
  'code-2': Code2,
  users: Users,
  'building-2': Building2,
  briefcase: Briefcase,
  phone: Phone,
  mail: Mail,
  'map-pin': MapPin,
  globe: Globe,
  paperclip: Paperclip,
};

/** 按字段类型返回默认图标（日期含时间时自动切换为 CalendarClock） */
export function defaultCustomFieldIcon(type: CustomFieldType, config?: CustomFieldConfig | null): LucideIcon {
  switch (type) {
    case 'text': return Type;
    case 'textarea': return AlignLeft;
    case 'number': return Hash;
    case 'select': return CircleDot;
    case 'multi_select': return ListChecks;
    case 'date': return config?.include_time ? CalendarClock : Calendar;
    case 'user': return UserRound;
    case 'checkbox': return SquareCheck;
    case 'url': return Link2;
  }
}

/** 解析自定义字段展示图标（优先 config.icon，未设置或不合法时按类型使用默认图标） */
export function resolveCustomFieldIcon(field: Pick<CustomField, 'type' | 'config'>): LucideIcon {
  const custom = field.config?.icon?.trim();
  if (custom && custom in FIELD_ICON_MAP) {
    return FIELD_ICON_MAP[custom];
  }
  return defaultCustomFieldIcon(field.type, field.config);
}
