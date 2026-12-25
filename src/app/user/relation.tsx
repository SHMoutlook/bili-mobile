import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Image,
  Pressable,
  StyleSheet,
  FlatList,
  ActivityIndicator,
} from 'react-native';
import { router, useLocalSearchParams, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../theme';
import { getFollowingList, getFollowerList, currentUserId, RelationUser } from '../../api/bilibili';

export default function RelationScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ type?: string; mid?: string }>();
  const type = params.type === 'followers' ? 'followers' : 'following';
  const mid = Number(params.mid ?? 0) || currentUserId();

  const [items, setItems] = useState<RelationUser[]>([]);
  const [pn, setPn] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    async (page: number) => {
      const fetcher = type === 'followers' ? getFollowerList : getFollowingList;
      const r = await fetcher(mid, page);
      setItems((prev) => (page === 1 ? r.items : [...prev, ...r.items]));
      setPn(page);
      setHasMore(r.hasMore);
    },
    [mid, type],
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
        <Text style={styles.title}>{type === 'followers' ? '粉丝' : '关注'}</Text>
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      ) : error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(u) => String(u.mid)}
          contentContainerStyle={{ paddingBottom: 40 }}
          renderItem={({ item }) => (
            <Pressable
              style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
              onPress={() => router.push(`/space/${item.mid}`)}
            >
              <Image source={{ uri: item.face }} style={styles.avatar} />
              <View style={styles.info}>
                <View style={styles.nameRow}>
                  <Text style={styles.name} numberOfLines={1}>
                    {item.name}
                  </Text>
                  {item.following && (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>已关注</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.sign} numberOfLines={1}>
                  {item.sign || '这个人很懒，什么都没写'}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.faint} />
            </Pressable>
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
          ListEmptyComponent={
            <Text style={styles.emptyText}>
              {type === 'followers' ? '还没有粉丝' : '还没有关注任何人'}
            </Text>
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
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.cardAlt },
  info: { flex: 1, gap: 5 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { color: colors.text, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  badge: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
    backgroundColor: colors.cardAlt,
  },
  badgeText: { color: colors.faint, fontSize: 9 },
  sign: { color: colors.faint, fontSize: 11 },
  endText: { color: colors.faint, fontSize: 11, textAlign: 'center', paddingVertical: 16 },
  emptyText: { color: colors.faint, fontSize: 12, textAlign: 'center', paddingVertical: 40 },
});
