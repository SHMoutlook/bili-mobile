import React, { useEffect } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { DM_FONT, LANE_H } from './constants';
import type { ScrollDmItem, StaticDmItem } from './types';

/** 滚动弹幕视图：动画必须在组件挂载后启动，否则 useNativeDriver 找不到视图导致整条不显示 */
function ScrollDmView({
  item,
  viewW,
  onMounted,
}: {
  item: ScrollDmItem;
  viewW: number;
  onMounted: (it: ScrollDmItem) => void;
}) {
  useEffect(() => {
    onMounted(item);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const textW = Math.max(40, item.text.length * (DM_FONT + 1));
  const translateX = item.anim.interpolate({
    inputRange: [0, 1],
    outputRange: [viewW, -textW],
  });
  return (
    <Animated.Text
      style={[
        styles.dmText,
        { top: item.lane * LANE_H, color: item.colorHex, transform: [{ translateX }] },
      ]}
    >
      {item.text}
    </Animated.Text>
  );
}

export interface DanmakuLayerProps {
  /** 滚动弹幕列表（由 useDanmaku 产出） */
  items: ScrollDmItem[];
  /** 顶部 / 底部弹幕列表（由 useDanmaku 产出） */
  statics: StaticDmItem[];
  /** 弹幕轨道宽度（弹幕从右边缘进入） */
  width: number;
  /** 单条弹幕挂载回调（用来启动动画） */
  onMounted: (it: ScrollDmItem) => void;
  /** 容器定位由调用方决定：详情页为屏幕顶部固定带，全屏页铺满整屏 */
  style?: StyleProp<ViewStyle>;
}

/**
 * 纯渲染层：只负责把弹幕画出来，不关心播放器、时间轴和位置。
 * 位置/尺寸完全由外部 style 决定，因此可以挂在任意容器上（详情页、全屏页、独立预览）。
 */
export default function DanmakuLayer({ items, statics, width, onMounted, style }: DanmakuLayerProps) {
  return (
    <View style={[styles.layer, style]} pointerEvents="none">
      {items.map((d) => (
        <ScrollDmView key={d.key} item={d} viewW={width} onMounted={onMounted} />
      ))}
      {statics.map((d) => (
        <Text
          key={d.key}
          style={[
            styles.dmText,
            styles.dmStatic,
            d.mode === 'top' ? { top: 4 } : { bottom: 4 },
            { color: d.colorHex },
          ]}
        >
          {d.text}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  dmText: {
    position: 'absolute',
    left: 0,
    fontSize: DM_FONT,
    fontWeight: '600',
    lineHeight: LANE_H - 4,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 2,
  },
  dmStatic: { left: 0, right: 0, textAlign: 'center' },
});
