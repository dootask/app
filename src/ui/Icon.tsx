import type { LucideIcon } from 'lucide-react-native';

/** 图标统一出口：线宽与网页端一致（1.75） */
export function Icon({ icon: Glyph, size = 24, color, filled }: { icon: LucideIcon; size?: number; color: string; filled?: boolean }) {
  return <Glyph size={size} color={color} fill={filled ? color : 'none'} strokeWidth={1.75} />;
}
