import { useState, type ReactNode } from 'react';
import { Text, type TextStyle } from 'react-native';

import { isTap, markPressIn } from './TapPressable';

/** 按下时文字色的透明度（hex 两位，约 50%）；段落里的文字不支持 opacity，改用带透明度的颜色 */
const PRESSED_ALPHA = '80';

/**
 * 段落里可点的一段文字（链接、@、消息里的操作）：嵌在 Text 里用。
 * 关掉 iOS 系统的灰色高亮，按下时文字变淡（tint 为文字色，须为 #RRGGBB）；滚动、长按不算点按
 */
export function InlinePress({ tint, style, onPress, onLongPress, children }: {
  tint: string; style?: TextStyle; onPress?: () => void; onLongPress?: () => void; children: ReactNode;
}) {
  const [down, setDown] = useState(false);
  if (!onPress) return <Text style={style}>{children}</Text>;
  return (
    <Text
      suppressHighlighting
      style={[style, down && { color: `${tint}${PRESSED_ALPHA}` }]}
      onPressIn={(event) => {
        markPressIn(event);
        setDown(true);
      }}
      onPressOut={() => setDown(false)}
      onPress={(event) => isTap(event) && onPress()}
      onLongPress={onLongPress}
    >
      {children}
    </Text>
  );
}
