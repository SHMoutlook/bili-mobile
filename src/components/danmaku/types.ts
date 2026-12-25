import type { Animated } from 'react-native';

/** 滚动弹幕（右 → 左穿屏） */
export interface ScrollDmItem {
  key: string;
  text: string;
  colorHex: string;
  lane: number;
  anim: Animated.Value;
  fraction: number; // 已进行程 0..1
  segStartWall: number; // 当前动画段的起始墙钟
  animation: Animated.CompositeAnimation | null;
}

/** 顶部 / 底部固定弹幕 */
export interface StaticDmItem {
  key: string;
  text: string;
  colorHex: string;
  mode: 'top' | 'bottom';
  timeoutId: ReturnType<typeof setTimeout> | null;
  deadline: number;
  remainingMs: number;
}

/** 播放器每帧回传给弹幕引擎的进度快照（引擎不依赖播放器实例） */
export interface DanmakuProgress {
  currentTime: number;
  duration: number;
  playing: boolean;
  rate: number;
}
