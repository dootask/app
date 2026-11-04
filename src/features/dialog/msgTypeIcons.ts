import { FileText, FolderKanban, Image, Link2, ListTodo, MessageSquare, SquareCheckBig, Tag, Target, type LucideIcon } from 'lucide-react-native';

import type { MsgFilter } from './message/types';

/** 消息类型的图标：会话标题栏下的筛选、聊天内容的分类共用 */
export const MSG_TYPE_ICONS: Record<MsgFilter, LucideIcon> = {
  '': MessageSquare,
  tag: Tag,
  todo: ListTodo,
  image: Image,
  file: FileText,
  link: Link2,
};

/** 消息类型图标的颜色（同网页 public/images/dialog/*.svg），选中与否都用它 */
export const MSG_TYPE_COLORS: Record<MsgFilter, string> = {
  '': '#8BCF70',
  tag: '#9D95E5',
  todo: '#F27B6B',
  image: '#53CBAE',
  file: '#F9B552',
  link: '#619BF2',
};

/** 关联群打开的对象 */
export const LINKED_ICONS: Record<'project' | 'task' | 'okr', LucideIcon> = {
  project: FolderKanban,
  task: SquareCheckBig,
  okr: Target,
};

export const LINKED_COLORS: Record<'project' | 'task' | 'okr', string> = {
  project: '#6E99EB',
  task: '#9B96DF',
  okr: '#9B96DF',
};
