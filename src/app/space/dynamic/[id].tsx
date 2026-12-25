import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Image,
  Pressable,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { router, useLocalSearchParams, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../../../theme';
import CommentItem from '../../../components/CommentItem';
import { formatCount, timeAgo } from '../../../utils/format';
import {
  getDynamicDetail,
  getComments,
  DynamicDetail,
  Reply,
} from '../../../api/bilibili';

export default function DynamicDetailScreen() {
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = String(params.id ?? '');

  const [detail, setDetail] = useState<DynamicDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [loading, setLoading] = useState(true);

  const [comments, setComments] = useState<Reply[]>([]);
  const [offset, setOffset] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [cmtReady, setCmtReady] = useState(false);
  const [cmtLoading, setCmtLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const loadComments = useCallback(
    async (nextOffset: string, type: number, oid: string) => {
      const r = await getComments(oid, nextOffset, 3, type);
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.rpid));
        return [...prev, ...r.replies.filter((c) => !seen.has(c.rpid))];
      });
      setOffset(r.nextOffset ?? '');
      setHasMore(r.hasMore);
      setTotal(r.total);
    },
    [],
  );

  useEffect(() => {
    if (!id) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    getDynamicDetail(id)
      .then(async (d) => {
        setDetail(d);
        setDetailError('');
        try {
          await loadComments('', d.commentType, d.commentOid);
        } catch {
          setHasMore(false);
        }
      })
      .catch((e: any) => setDetailError(e?.message || '动态加载失败'))
      .finally(() => {
        setLoading(false);
        setCmtLoading(false);
        setCmtReady(true);
      });
  }, [id, loadComments]);

  const loadMore = async () => {
    if (!hasMore || loadingMore || !detail || !offset) return;
    setLoadingMore(true);
    try {
      await loadComments(offset, detail.commentType, detail.commentOid);
    } catch {
      // 静默失败
    } finally {
      setLoadingMore(false);
    }
  };

  const imgSize = (winW - 32 - 8) / 3;

  const header = detail ? (
    <View>
      <Pressable
        style={styles.authorRow}
        onPress={() => {
          if (detail.author.mid > 0) router.push(`/space/${detail.author.mid}`);
        }}
      >
        <Image source={{ uri: detail.author.face }} style={styles.avatar} />
        <View style={{ flex: 1 }}>
          <Text style={styles.authorName} numberOfLines={1}>
            {detail.author.name}
          </Text>
          <Text style={styles.time}>{timeAgo(detail.pubTime)}</Text>
        </View>
      </Pressable>

      {!!detail.text && <Text style={styles.text}>{detail.text}</Text>}

      {detail.images.length === 1 && (
        <Image
          source={{ uri: detail.images[0] }}
          style={styles.singleImage}
          resizeMode="cover"
        />
      )}
      {detail.images.length > 1 && (
        <View style={styles.imageGrid}>
          {detail.images.map((src, i) => (
            <Image
              key={`${src}-${i}`}
              source={{ uri: src }}
              style={{ width: imgSize, height: imgSize, borderRadius: radius.sm }}
              resizeMode="cover"
            />
          ))}
        </View>
      )}

      {detail.archive && (
        <Pressable
          style={({ pressed }) => [styles.archive, pressed && { opacity: 0.75 }]}
          onPress={() => router.push(`/video/${detail.archive!.bvid}`)}
        >
          <Image source={{ uri: detail.archive.cover }} style={styles.archiveCover} />
          <View style={{ flex: 1 }}>
            <Text style={styles.archiveTitle} numberOfLines={2}>
              {detail.archive.title}
            </Text>
            <Text style={styles.archiveMeta}>
              {formatCount(detail.archive.play)} 播放
            </Text>
          </View>
        </Pressable>
      )}

      <View style={styles.statRow}>
        <View style={styles.stat}>
          <Ionicons name="repeat-outline" size={14} color={colors.faint} />
          <Text style={styles.statText}>{formatCount(detail.stat.forward)}</Text>
        </View>
        <View style={styles.stat}>
          <Ionicons name="chatbubble-outline" size={14} color={colors.faint} />
          <Text style={styles.statText}>{formatCount(detail.stat.comment)}</Text>
        </View>
        <View style={styles.stat}>
          <Ionicons name="thumbs-up-outline" size={14} color={colors.faint} />
          <Text style={styles.statText}>{formatCount(detail.stat.like)}</Text>
        </View>
      </View>

      <View style={styles.commentHead}>
        <Text style={styles.commentTitle}>评论 {total > 0 ? total : ''}</Text>
      </View>
    </View>
  ) : null;

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title}>动态</Text>
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      ) : detailError ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{detailError}</Text>
          <Pressable style={styles.retryBtn} onPress={() => router.replace(`/space/dynamic/${id}`)}>
            <Text style={styles.retryText}>重试</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={comments}
          keyExtractor={(c) => String(c.rpid)}
          ListHeaderComponent={header ?? undefined}
          contentContainerStyle={{ paddingBottom: 40 }}
          renderItem={({ item }) => <CommentItem reply={item} />}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator style={{ marginVertical: 16 }} color={colors.accent} />
            ) : cmtReady && comments.length === 0 ? (
              <Text style={styles.emptyText}>
                {cmtLoading ? '评论加载中…' : '还没有评论'}
              </Text>
            ) : !hasMore && comments.length > 0 ? (
              <Text style={styles.emptyText}>没有更多评论了</Text>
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

  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 12,
  },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.cardAlt },
  authorName: { color: colors.text, fontSize: 14, fontWeight: '700' },
  time: { color: colors.faint, fontSize: 11, marginTop: 4 },

  text: { color: colors.text, fontSize: 14, lineHeight: 22, paddingHorizontal: 16 },
  singleImage: {
    width: '100%',
    height: 220,
    marginTop: 12,
  },
  imageGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    paddingHorizontal: 16,
    marginTop: 12,
  },

  archive: {
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 16,
    marginTop: 12,
    padding: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.card,
  },
  archiveCover: { width: 104, height: 64, borderRadius: radius.sm, backgroundColor: colors.cardAlt },
  archiveTitle: { color: colors.text, fontSize: 12, lineHeight: 17 },
  archiveMeta: { color: colors.faint, fontSize: 11, marginTop: 6 },

  statRow: { flexDirection: 'row', gap: 20, paddingHorizontal: 16, marginTop: 16 },
  stat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statText: { color: colors.faint, fontSize: 12 },

  commentHead: {
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    marginTop: 14,
  },
  commentTitle: { color: colors.text, fontSize: 13, fontWeight: '700' },

  center: { alignItems: 'center', marginTop: 40, gap: 12 },
  errorText: { color: colors.sub, fontSize: 13 },
  retryBtn: {
    paddingHorizontal: 18,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: colors.card,
  },
  retryText: { color: colors.text, fontSize: 12 },
  emptyText: { color: colors.faint, fontSize: 12, textAlign: 'center', paddingVertical: 20 },
});
