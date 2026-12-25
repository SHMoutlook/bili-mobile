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
import { getSubReplies } from '../../api/bilibili';
import type { Reply } from '../../api/bilibili';
import CommentItem from '../../components/CommentItem';

export default function RepliesScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ aid?: string; rpid?: string; count?: string }>();
  const aid = Number(Array.isArray(params.aid) ? params.aid[0] : params.aid) || 0;
  const rpid = Number(Array.isArray(params.rpid) ? params.rpid[0] : params.rpid) || 0;
  const count = Number(Array.isArray(params.count) ? params.count[0] : params.count) || 0;

  const [items, setItems] = useState<Reply[]>([]);
  const [rootReply, setRootReply] = useState<Reply | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    async (pn: number, append: boolean) => {
      if (append) setLoadingMore(true);
      try {
        const r = await getSubReplies(aid, rpid, pn);
        if (r.root) setRootReply(r.root);
        setItems((prev) => {
          if (!append) return r.replies;
          const seen = new Set(prev.map((x) => x.rpid));
          return prev.concat(r.replies.filter((x) => !seen.has(x.rpid)));
        });
        setHasMore(r.hasMore);
        setPage(pn);
      } catch (e: any) {
        if (!append) setError(e?.message || '加载失败');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [aid, rpid],
  );

  useEffect(() => {
    load(1, false);
  }, [load]);

  // 滑到底部附近自动加载下一页（和详情页评论一致的策略）
  const onEndReached = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    load(page + 1, true);
  }, [loading, loadingMore, hasMore, load, page]);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title}>{count > 0 ? `${count} 条回复` : '回复'}</Text>
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      ) : error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(r, i) => `${r.rpid}-${i}`}
          contentContainerStyle={{ paddingBottom: 40 }}
          onEndReached={onEndReached}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={
            rootReply ? (
              <View style={styles.rootWrap}>
                <CommentItem reply={rootReply} />
                <View style={styles.rootDivider} />
              </View>
            ) : undefined
          }
          renderItem={({ item }) => <CommentItem reply={item} />}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator style={{ paddingVertical: 14 }} size="small" color={colors.accent} />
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
  rootWrap: { backgroundColor: colors.card },
  rootDivider: { height: 8, backgroundColor: colors.bg },
});
