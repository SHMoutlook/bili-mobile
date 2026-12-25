import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { router, useLocalSearchParams, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../theme';
import VideoCard from '../../components/VideoCard';
import { getCollectionVideos, VideoItem } from '../../api/bilibili';

export default function CollectionScreen() {
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const params = useLocalSearchParams<{ mid?: string; kind?: string; id?: string; title?: string }>();
  const mid = Number(params.mid ?? 0);
  const id = Number(params.id ?? 0);
  const kind = params.kind === 'series' ? 'series' : 'season';
  const title = params.title ? decodeURIComponent(params.title) : '合集';
  const cardW = (winW - 16 * 2 - 10) / 2;

  const [items, setItems] = useState<VideoItem[]>([]);
  const [pn, setPn] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    async (page: number) => {
      const r = await getCollectionVideos(mid, kind, id, page);
      setItems((prev) => (page === 1 ? r.items : [...prev, ...r.items]));
      setPn(page);
      setHasMore(r.hasMore);
    },
    [mid, kind, id],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(1)
      .catch((e: any) => setError(e?.message || '加载失败'))
      .finally(() => setLoading(false));
  }, [load]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      await load(pn + 1);
    } catch {
      // 静默失败
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.count}>{items.length > 0 ? `${items.length} 个视频` : ''}</Text>
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      ) : error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(v) => v.bvid}
          numColumns={2}
          columnWrapperStyle={styles.column}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 40 }}
          renderItem={({ item }) => (
            <VideoCard
              item={item}
              width={cardW}
              onPress={() =>
                router.push({
                  pathname: '/video/[bvid]',
                  params: {
                    bvid: item.bvid,
                    collMid: String(mid),
                    collKind: kind,
                    collId: String(id),
                    collTitle: title,
                  },
                })
              }
            />
          )}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator style={{ marginVertical: 16 }} color={colors.accent} />
            ) : !hasMore && items.length > 0 ? (
              <Text style={styles.endText}>没有更多了</Text>
            ) : undefined
          }
          ListEmptyComponent={<Text style={styles.emptyText}>合集里还没有视频</Text>}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  backBtn: { padding: 4 },
  title: { color: colors.text, fontSize: 17, fontWeight: '700', flex: 1 },
  count: { color: colors.faint, fontSize: 11 },
  column: { paddingHorizontal: 16, gap: 10 },
  errorText: { color: colors.sub, fontSize: 13, textAlign: 'center', marginTop: 40 },
  endText: { color: colors.faint, fontSize: 11, textAlign: 'center', paddingVertical: 16 },
  emptyText: { color: colors.faint, fontSize: 12, textAlign: 'center', paddingVertical: 40 },
});
