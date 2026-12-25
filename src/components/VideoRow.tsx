import React from 'react';
import { View, Text, Pressable, Image, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius } from '../theme';
import { formatCount, formatDuration } from '../utils/format';
import type { VideoItem } from '../api/bilibili';

export default function VideoRow({ item, onPress }: { item: VideoItem; onPress: () => void }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
      onPress={onPress}
    >
      <View style={styles.coverWrap}>
        <Image source={{ uri: item.pic }} style={styles.cover} resizeMode="cover" />
        {!!formatDuration(item.duration) && (
          <Text style={styles.duration}>{formatDuration(item.duration)}</Text>
        )}
      </View>
      <View style={styles.info}>
        <Text style={styles.title} numberOfLines={2}>
          {item.title}
        </Text>
        <Text style={styles.up} numberOfLines={1}>
          {item.owner.name}
        </Text>
        <View style={styles.stats}>
          <Ionicons name="play" size={11} color={colors.faint} />
          <Text style={styles.statText}>{formatCount(item.stat.view)}</Text>
          <Ionicons name="chatbubble-ellipses-outline" size={11} color={colors.faint} style={{ marginLeft: 10 }} />
          <Text style={styles.statText}>{formatCount(item.stat.danmaku)}</Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  coverWrap: {
    width: 142,
    height: 88,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.cardAlt,
  },
  cover: { width: '100%', height: '100%' },
  duration: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    color: '#fff',
    fontSize: 10,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 4,
    borderRadius: 3,
    overflow: 'hidden',
  },
  info: {
    flex: 1,
    marginLeft: 10,
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  title: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '500',
  },
  up: {
    color: colors.sub,
    fontSize: 11,
    marginTop: 4,
  },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  statText: {
    color: colors.faint,
    fontSize: 10,
    marginLeft: 2,
  },
});
