import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  FlatList,
  ActivityIndicator,
} from 'react-native';
import { router, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../theme';
import { getHistory } from '../../api/bilibili';
import type { VideoItem } from '../../api/bilibili';
import VideoRow from '../../components/VideoRow';

export default function HistoryScreen() {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<VideoItem[]>([]);
  const [cursor, setCursor] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (viewAt: number, append: boolean) => {
    try {
      const r = await getHistory(viewAt);
      setItems((prev) => (append ? [...prev, ...r.items] : r.items));
      setCursor(r.nextCursor);
      setHasMore(r.hasMore);
    } catch (e: any) {
      if (!append) setError(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(0, false);
  }, [load]);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title}>观看历史</Text>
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
              <Pressable style={styles.more} onPress={() => load(cursor, true)}>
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
  title: { color: colors.text, fontSize: 17, fontWeight: '700' },
  errorText: { color: colors.sub, fontSize: 13, textAlign: 'center', marginTop: 40 },
  more: { alignItems: 'center', paddingVertical: 14 },
  moreText: { color: colors.sub, fontSize: 13 },
});
