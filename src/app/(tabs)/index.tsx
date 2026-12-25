import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  Pressable,
  RefreshControl,
  Alert,
  ActivityIndicator,
  Image,
  ScrollView,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../../theme';
import { getPopular, getRanking, VideoItem } from '../../api/bilibili';
import VideoCard from '../../components/VideoCard';
import { EmptyState, FooterHint, LoadingFooter } from '../../components/ListStates';
import { formatDuration } from '../../utils/format';
import { clearProgress, hydrateProgress, useProgressList } from '../../utils/progress';
import type { WatchProgress } from '../../utils/progress';

type Mode = 'recommend' | 'ranking';

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>('recommend');
  const [items, setItems] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const pageRef = useRef(1);
  const hasMoreRef = useRef(true);
  const requestIdRef = useRef(0);
  const [cardWidth, setCardWidth] = useState(160);

  /* 继续观看：本机播放进度（最多展示 5 条，已看完的不显示） */
  const progressList = useProgressList();
  useEffect(() => {
    hydrateProgress();
  }, []);
  const continueList = progressList
    .filter((p) => p.position > 3 && (p.duration <= 0 || p.duration - p.position > 5))
    .slice(0, 5);

  const loadFirst = useCallback(async (m: Mode, refresh = false) => {
    const id = ++requestIdRef.current;
    if (refresh) setRefreshing(true);
    else setLoading(true);
    pageRef.current = 1;
    hasMoreRef.current = true;
    try {
      const data = m === 'recommend' ? await getPopular(1) : await getRanking();
      if (id !== requestIdRef.current) return;
      setItems(data);
      hasMoreRef.current = m === 'recommend' && data.length >= 20;
    } catch (e: any) {
      if (id === requestIdRef.current) {
        Alert.alert('加载失败', e?.message || '网络异常，请稍后再试');
      }
    } finally {
      if (id === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    loadFirst(mode);
  }, [mode, loadFirst]);

  const loadMore = async () => {
    if (mode !== 'recommend' || loadingMore || !hasMoreRef.current || loading) return;
    setLoadingMore(true);
    try {
      const next = pageRef.current + 1;
      const data = await getPopular(next);
      pageRef.current = next;
      if (data.length === 0) hasMoreRef.current = false;
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.bvid));
        return prev.concat(data.filter((x) => !seen.has(x.bvid)));
      });
    } catch {
      // 静默失败，用户可再次上拉
    } finally {
      setLoadingMore(false);
    }
  };

  const openVideo = (item: VideoItem) => {
    router.push({ pathname: '/video/[bvid]', params: { bvid: item.bvid } });
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <Text style={styles.brand}>哔哩哔哩</Text>
          <Text style={styles.brandSub}>第三方客户端</Text>
        </View>
        <View style={styles.segment}>
          <Pressable
            style={[styles.segItem, mode === 'recommend' && styles.segItemActive]}
            onPress={() => setMode('recommend')}
          >
            <Ionicons
              name="flame"
              size={13}
              color={mode === 'recommend' ? colors.text : colors.faint}
            />
            <Text style={[styles.segText, mode === 'recommend' && styles.segTextActive]}>
              推荐
            </Text>
          </Pressable>
          <Pressable
            style={[styles.segItem, mode === 'ranking' && styles.segItemActive]}
            onPress={() => setMode('ranking')}
          >
            <Ionicons
              name="trophy"
              size={13}
              color={mode === 'ranking' ? colors.text : colors.faint}
            />
            <Text style={[styles.segText, mode === 'ranking' && styles.segTextActive]}>
              排行榜
            </Text>
          </Pressable>
        </View>
      </View>

      <FlatList
        data={items}
        keyExtractor={(item, i) => `${item.bvid}-${i}`}
        numColumns={2}
        columnWrapperStyle={styles.column}
        contentContainerStyle={styles.listContent}
        renderItem={({ item }) => (
          <VideoCard item={item} width={cardWidth} onPress={() => openVideo(item)} />
        )}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          const next = Math.floor((w - 16 * 2 - 10) / 2);
          if (next !== cardWidth) setCardWidth(next);
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.accent}
            colors={[colors.accent]}
            onRefresh={() => loadFirst(mode, true)}
          />
        }
        ListHeaderComponent={
          continueList.length ? (
            <ContinueWatching
              items={continueList}
              onOpen={(p) => router.push(`/video/${p.bvid}`)}
            />
          ) : undefined
        }
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator style={{ marginTop: 60 }} color={colors.accent} />
          ) : (
            <EmptyState title="暂无内容" desc="下拉刷新试试" />
          )
        }
        ListFooterComponent={
          loadingMore ? (
            <LoadingFooter />
          ) : !loading && items.length > 0 && !hasMoreRef.current ? (
            <FooterHint text="已经到底啦" />
          ) : undefined
        }
      />
    </View>
  );
}

/** 首页顶部的「继续观看」横向列表（本机播放进度） */
function ContinueWatching({
  items,
  onOpen,
}: {
  items: WatchProgress[];
  onOpen: (p: WatchProgress) => void;
}) {
  const onClear = () => {
    Alert.alert('清空继续观看', '确定清空本机记录的观看进度吗？', [
      { text: '取消', style: 'cancel' },
      { text: '清空', style: 'destructive', onPress: () => clearProgress() },
    ]);
  };

  return (
    <View style={styles.continueBlock}>
      <View style={styles.continueHeader}>
        <Text style={styles.continueTitle}>继续观看</Text>
        <Pressable onPress={onClear} hitSlop={8}>
          <Text style={styles.continueClear}>清空</Text>
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.continueList}
      >
        {items.map((p) => {
          const pct = p.duration > 0 ? Math.min(100, (p.position / p.duration) * 100) : 0;
          return (
            <Pressable key={p.bvid} style={styles.continueCard} onPress={() => onOpen(p)}>
              <View style={styles.continueCover}>
                <Image source={{ uri: p.cover }} style={styles.continueImg} />
                <View style={styles.continueProgressTrack}>
                  <View style={[styles.continueProgressBar, { width: `${pct}%` }]} />
                </View>
                {!!formatDuration(p.position) && (
                  <Text style={styles.continueTime}>{formatDuration(p.position)}</Text>
                )}
              </View>
              <Text style={styles.continueName} numberOfLines={2}>
                {p.title}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  continueBlock: {
    paddingTop: 4,
    paddingBottom: 10,
  },
  continueHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  continueTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  continueClear: { color: colors.faint, fontSize: 11 },
  continueList: { paddingHorizontal: 16, gap: 10 },
  continueCard: { width: 148 },
  continueCover: {
    width: 148,
    height: 83,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.cardAlt,
  },
  continueImg: { width: '100%', height: '100%' },
  continueProgressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  continueProgressBar: { height: '100%', backgroundColor: colors.accent },
  continueTime: {
    position: 'absolute',
    right: 4,
    bottom: 6,
    color: '#fff',
    fontSize: 9,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 3,
    paddingHorizontal: 3,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  continueName: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 5,
    fontWeight: '500',
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
  },
  brand: {
    color: colors.accent,
    fontSize: 21,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  brandSub: {
    color: colors.faint,
    fontSize: 10,
    marginBottom: 3,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 3,
  },
  segItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.lg,
  },
  segItemActive: {
    backgroundColor: colors.cardAlt,
  },
  segText: {
    color: colors.faint,
    fontSize: 12,
  },
  segTextActive: {
    color: colors.text,
    fontWeight: '600',
  },
  column: {
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  listContent: {
    paddingTop: 4,
    paddingBottom: 16,
  },
});
