/**
 * 图片显示尺寸：按原图比例缩进最大框；没有尺寸时用固定占位，保证图片晚到不改变高度
 */

export const MEDIA_BOX = { width: 240, height: 320 };
export const STICKER_BOX = { width: 140, height: 140 };
/** 富文本里的图片 */
export const INLINE_IMAGE_BOX = { width: 220, height: 280 };

const MIN_SIDE = 64;

export function fitSize(width: number, height: number, box: { width: number; height: number }) {
  if (!(width > 0 && height > 0)) return { width: box.width, height: Math.round(box.width * 0.75) };
  const scale = Math.min(1, box.width / width, box.height / height);
  return {
    width: Math.max(MIN_SIDE, Math.round(width * scale)),
    height: Math.max(MIN_SIDE, Math.round(height * scale)),
  };
}
