import { Platform, type TextStyle } from 'react-native';

import { useAppTheme } from '../bridge/messages/theme';

/** 原生页面设计 token，取值见 docs/native-ui-spec.md。页面只引用这里，不写颜色字面量。 */

const light = {
  bg: '#F2F3F5',
  surface: '#FFFFFF',
  /** 应用页没配背景色时的底色（与网页 --color-canvas 一致：浅色白、深色比 bg 亮一点） */
  canvas: '#FFFFFF',
  surface2: '#F7F8FA',
  fill: '#F0F1F3',
  fillPressed: '#E6E7EA',
  /** 对话框里的灰色药丸按钮（取消等），比 fill 深一档，压在白底上看得出 */
  fillButton: '#E9EAEE',
  /** 分段控件里选中的那一段（叠在 fill 上） */
  segmentActive: '#FFFFFF',
  separator: '#E5E6EB',
  /** 应用页右上角胶囊的底色（与网页 --color-capsule 一致，用时叠 60% 透明度） */
  capsule: '#E4E6EA',
  text: '#1F2329',
  text2: '#646A73',
  text3: '#8F959E',
  text4: '#BBBFC4',
  overlay: 'rgba(0,0,0,0.4)',
  /** 长按消息时压在页面上的遮罩，比弹窗遮罩更重，突出浮起的消息 */
  menuScrim: 'rgba(0,0,0,0.2)',
  primary: '#84C56A',
  primaryText: '#347D1A',
  primarySoft: '#EDF7E8',
  rowHighlight: 'rgba(132,197,106,0.14)',
  danger: '#F04A4A',
  warning: '#F5A524',
  /** 警示色文字 / 图标（白底上 warning 对比度不足） */
  warningText: '#A05E00',
  /** 警示色浅底（如权限「完全允许」的图标块） */
  warningSoft: '#FEF3E2',
  link: '#1C6BD5',
  /** 蓝色浅底（如权限「只读」的图标块） */
  linkSoft: '#EAF2FD',
  /** 工作流状态没设颜色时按状态取（未开始、进行中、待测试、已完成，与网页 --color-status-* 一致） */
  statusStart: '#FF7070',
  statusProgress: '#FC984B',
  statusTest: '#2F99EC',
  statusEnd: '#0BC037',
  online: '#34C759',
  badge: '#F04A4A',
  bubbleIn: '#FFFFFF',
  bubbleInText: '#1F2329',
  bubbleInMeta: '#8F959E',
  bubbleOut: '#D9F2CC',
  bubbleOutText: '#1F2329',
  bubbleOutMeta: '#5E8A4E',
  /** 气泡里的二级块（引用、代码、表情回应）：叠在气泡底色上 */
  bubbleOverlay: 'rgba(0,0,0,0.05)',
  /** 图片上的时间等浮层 */
  mediaScrim: 'rgba(0,0,0,0.45)',
};

export type Colors = typeof light;

const dark: Colors = {
  bg: '#000000',
  surface: '#1C1C1E',
  canvas: '#0F0F11',
  surface2: '#2C2C2E',
  fill: '#2C2C2E',
  fillPressed: '#3A3A3C',
  fillButton: '#3A3A3C',
  segmentActive: '#636366',
  separator: '#38383A',
  capsule: '#3C3C3C',
  text: '#F2F2F2',
  text2: '#AEAEB2',
  text3: '#98989D',
  text4: '#5C5C60',
  overlay: 'rgba(0,0,0,0.6)',
  menuScrim: 'rgba(0,0,0,0.4)',
  primary: '#84C56A',
  primaryText: '#9AD682',
  primarySoft: '#1F2D1A',
  rowHighlight: 'rgba(132,197,106,0.22)',
  danger: '#FF6961',
  warning: '#FFB340',
  warningText: '#FFB340',
  warningSoft: '#3A2C14',
  link: '#6AA6F5',
  linkSoft: '#17283F',
  statusStart: '#FF7B72',
  statusProgress: '#F5A05E',
  statusTest: '#4DA8F0',
  statusEnd: '#3DCB5F',
  online: '#30D158',
  badge: '#FF453A',
  bubbleIn: '#1C1C1E',
  bubbleInText: '#F2F2F2',
  bubbleInMeta: '#7C7C80',
  bubbleOut: '#2B4A22',
  bubbleOutText: '#F2F2F2',
  bubbleOutMeta: '#9CC28C',
  bubbleOverlay: 'rgba(255,255,255,0.08)',
  mediaScrim: 'rgba(0,0,0,0.55)',
};

/** 无图头像底色（与网页一致） */
export const avatarColors = {
  // 会话头像按群类型；单聊没有对方资料时用 default
  group: {
    department: '#5BC7B0',
    project: '#6E99EB',
    task: '#9B96DF',
    okr: '#9B96DF',
    default: '#61B2F9',
  },
  // 成员头像（含机器人、系统）：主色底配白字或白色图标
  user: '#84C56A',
};

/** 人员选择页里部门、项目的图标色块（与网页 UserSelect 一致），配白色图标；部门按顺序轮换 */
export const sourceColors = {
  all: '#7BA7D9',
  departments: ['#7BA7D9', '#8FC1A9', '#D9A27B', '#B49AD6', '#D98F9F', '#7FBFC9', '#C9B26F', '#9AA6B8'],
  noDepartment: '#C2C6CC',
  departmentEntry: '#5BC7B0',
  project: '#6E99EB',
};

/** 消息卡片里的图标色块（文件类型、位置、会议），两种主题通用，配白色图标 */
export const tileColors = {
  pdf: '#E8584F',
  doc: '#4A86E8',
  sheet: '#3BA55C',
  slide: '#EE8A3C',
  archive: '#B58A4C',
  image: '#9B7BE0',
  video: '#E05A8A',
  audio: '#2FB5A9',
  code: '#6B7A90',
  other: '#8F959E',
  location: '#F0883E',
  meeting: '#4A86E8',
};

/** 任务标签：新建时可选的颜色（同网页示例标签的配色），没设颜色的标签用 fallback；文字按底色深浅取 onDark / onLight */
export const tagColors = {
  palette: ['#007BFF', '#17A2B8', '#20C997', '#28A745', '#FFC107', '#FD7E14', '#DC3545', '#E83E8C', '#6F42C1', '#6C757D'],
  fallback: '#84C56A',
  onDark: '#FFFFFF',
  onLight: '#1F2329',
};

const font = (fontSize: number, lineHeight: number, fontWeight: TextStyle['fontWeight']) => ({ fontSize, lineHeight, fontWeight });

export const typography = {
  title1: font(22, 28, '700'),
  title2: font(17, 22, '600'),
  body: font(16, 22, '400'),
  callout: font(15, 20, '400'),
  subhead: font(14, 19, '400'),
  footnote: font(13, 18, '400'),
  caption: font(12, 16, '400'),
  caption2: font(11, 13, '500'),
};

/**
 * 单行输入框的字体：不带行高。iOS 单行输入框设了 lineHeight 时，占位文字不按行高排、输入的文字按行高排，
 * 打第一个字时文字会上下跳一下
 */
export const inputTypography = {
  body: { fontSize: typography.body.fontSize, fontWeight: typography.body.fontWeight },
  callout: { fontSize: typography.callout.fontSize, fontWeight: typography.callout.fontWeight },
  subhead: { fontSize: typography.subhead.fontSize, fontWeight: typography.subhead.fontWeight },
} satisfies Record<string, TextStyle>;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, page: 16 };

export const radius = {
  bubble: 18,
  bubbleTight: 6,
  card: 12,
  block: 10,
  image: 12,
  sheet: Platform.OS === 'ios' ? 14 : 28,
  /** 居中对话框（iOS 26 / MD3 的大圆角） */
  dialog: Platform.OS === 'ios' ? 32 : 28,
  pill: 999,
};

export const size = {
  navBar: 52,
  touch: Platform.OS === 'ios' ? 44 : 48,
  rowSingle: 52,
  rowDouble: 64,
};

/** 等宽字体（代码） */
export const monoFont = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

export const pressed = { iconOpacity: 0.5, primaryOpacity: 0.85 };

export type ThemeName = 'light' | 'dark';

export function colorsFor(themeName: ThemeName): Colors {
  return themeName === 'dark' ? dark : light;
}

/** 跟随应用主题（网页里选的主题，未选时跟随系统） */
export function useColors(): Colors {
  const { themeName } = useAppTheme();
  return colorsFor(themeName === 'dark' ? 'dark' : 'light');
}
