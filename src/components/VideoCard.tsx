import React, { useEffect } from 'react';
import { View, Text, Pressable, Image, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius } from '../theme';
import { formatCount, formatDuration } from '../utils/format';
import { hydrateWatchLater, toggleWatchLater, useInWatchLater } from '../utils/watchlater';
import { isLoggedIn } from '../api/client';
import type { VideoItem } from '../api/bilibili';

interface Props {
  item: VideoItem;
  onPress: () => void;
  width: number;
}

export default function VideoCard({ item, onPress, width }: Props) {
  const saved = useInWatchLater(item.aid);

  useEffect(() => {
    hydrateWatchLater();
  }, []);

  const onToggleWatchLater = async () => {
    if (!isLoggedIn()) {
      router.push('/login');
      return;
    }
    try {
      await toggleWatchLater(item.aid);
    } catch (e: any) {
      Alert.alert('操作失败', e?.message || '请稍后再试');
    }
  };

  return (
    <Pressable
      style={({ pressed }) => [styles.card, { width }, pressed && { opacity: 0.7 }]}
      onPress={onPress}
    >
      <View style={[styles.coverWrap, { width, height: width * 0.625 }]}>
        <Image source={{ uri: item.pic }} style={styles.cover} resizeMode="cover" />
        {/* 右上角：加入 / 取消稍后再看（点一下加入，再点取消） */}
        <Pressable
          style={styles.watchLaterBtn}
          onPress={onToggleWatchLater}
          hitSlop={6}
          accessibilityLabel={saved ? '取消稍后再看' : '加入稍后再看'}
        >
          <Ionicons
            name={saved ? 'time' : 'time-outline'}
            size={15}
            color={saved ? colors.accent : '#fff'}
          />
        </Pressable>
        {/* 底部统计条：渐变背景（底部深 → 顶部透明），避免死板的黑条 */}
        <LinearGradient colors={['transparent', 'rgba(0,0,0,0.55)']} style={styles.bottomBar}>
          <View style={styles.statBadge}>
            <Ionicons name="play" size={10} color="#fff" />
            <Text style={styles.statBadgeText}>{formatCount(item.stat.view)}</Text>
          </View>
          <View style={styles.statBadge}>
            <Ionicons name="chatbubble-ellipses-outline" size={10} color="#fff" />
            <Text style={styles.statBadgeText}>{formatCount(item.stat.danmaku)}</Text>
          </View>
          <View style={{ flex: 1 }} />
          {!!formatDuration(item.duration) && (
            <Text style={styles.duration}>{formatDuration(item.duration)}</Text>
          )}
        </LinearGradient>
      </View>
      <Text style={styles.title} numberOfLines={2}>
        {item.title}
      </Text>
      <Text style={styles.up} numberOfLines={1}>
        {item.owner.name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: 14,
  },
  coverWrap: {
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.cardAlt,
  },
  cover: {
    width: '100%',
    height: '100%',
  },
  watchLaterBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 6,
    paddingTop: 12,
    paddingBottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  statBadgeText: {
    color: '#fff',
    fontSize: 10,
  },
  duration: {
    color: '#fff',
    fontSize: 10,
  },
  title: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 6,
    fontWeight: '500',
  },
  up: {
    color: colors.faint,
    fontSize: 11,
    marginTop: 3,
  },
});
