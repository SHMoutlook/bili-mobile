import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  FlatList,
  ActivityIndicator,
} from 'react-native';
import { router, useLocalSearchParams, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../theme';
import { getFavFolderVideos } from '../../api/bilibili';
import type { VideoItem } from '../../api/bilibili';
import VideoRow from '../../components/VideoRow';

export default function FavFolderScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ media_id?: string; title?: string }>();
  const mediaId = Number(Array.isArray(params.media_id) ? params.media_id[0] : params.media_id) || 0;
  const title = (Array.isArray(params.title) ? params.title[0] : params.title) || '收藏夹';

  const [items, setItems] = useState<VideoItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(
    async (pn: number, append: boolean) => {
      try {
        const r = await getFavFolderVideos(mediaId, pn);
        setItems((prev) => (append ? [...prev, ...r.items] : r.items));
        setHasMore(r.hasMore);
        setPage(pn);
      } catch (e: any) {
        if (!append) setError(e?.message || '加载失败');
      } finally {
        setLoading(false);
      }
    },
    [mediaId],
  );

  useEffect(() => {
    load(1, false);
  }, [load]);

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
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      ) : error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(v, i) => `${v.bvid}-${i}`}
          contentContainerStyle={{ paddingBottom: 40 }}
          renderItem={({ item }) => (
            <VideoRow item={item} onPress={() => router.push(`/video/${item.bvid}`)} />
          )}
          ListFooterComponent={
            hasMore ? (
              <Pressable style={styles.more} onPress={() => load(page + 1, true)}>
                <Text style={styles.moreText}>加载更多</Text>
              </Pressable>
            ) : undefined
          }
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
  errorText: { color: colors.sub, fontSize: 13, textAlign: 'center', marginTop: 40 },
  more: { alignItems: 'center', paddingVertical: 14 },
  moreText: { color: colors.sub, fontSize: 13 },
});
