import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  Pressable,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  RefreshControl,
  Alert,
} from 'react-native';
import { router, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../../theme';
import { getBvidByAid, getMsgFeed, getMsgUnread } from '../../api/bilibili';
import type { MsgItem, MsgKind } from '../../api/bilibili';
import { timeAgo } from '../../utils/format';

const TABS: { key: MsgKind; label: string }[] = [
  { key: 'reply', label: '回复我的' },
  { key: 'at', label: '@我的' },
  { key: 'like', label: '赞' },
  { key: 'system', label: '系统' },
];

const EMPTY = { reply: 0, at: 0, like: 0, system: 0, total: 0 };

export default function MessageScreen() {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<MsgKind>('reply');
  const [items, setItems] = useState<MsgItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [unread, setUnread] = useState(EMPTY);
  const [jumping, setJumping] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const pageRef = useRef(1);
  const hasMoreRef = useRef(true);
  const requestIdRef = useRef(0);

  const refreshUnread = useCallback(() => {
    getMsgUnread()
      .then(setUnread)
      .catch(() => {});
  }, []);

  const load = useCallback(async (kind: MsgKind, page: number, replace: boolean) => {
    const id = ++requestIdRef.current;
    if (replace) {
      setLoading(true);
      setError('');
    } else {
      setLoadingMore(true);
    }
    try {
      const res = await getMsgFeed(kind, page);
      if (id !== requestIdRef.current) return;
      pageRef.current = page;
      hasMoreRef.current = res.hasMore;
      setHasMore(res.hasMore);
      setItems((prev) => {
        if (replace) return res.items;
        const seen = new Set(prev.map((x) => x.id));
        return prev.concat(res.items.filter((x) => !seen.has(x.id)));
      });
    } catch (e: any) {
      if (id !== requestIdRef.current) return;
      if (replace) {
        setItems([]);
        setError(e?.message || '加载失败');
      }
    } finally {
      if (id === requestIdRef.current) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    refreshUnread();
  }, [refreshUnread]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(tab, 1, true);
  }, [tab, load]);

  const loadMore = () => {
    if (loading || loadingMore || !hasMoreRef.current) return;
    load(tab, pageRef.current + 1, false);
  };

  const onRefresh = () => {
    setRefreshing(true);
    refreshUnread();
    load(tab, 1, true);
  };

  const openItem = async (m: MsgItem) => {
    // 网页链接里能直接拿到 BV 号时优先用它，省掉一次 aid→bvid 请求
    if (m.bvid) {
      router.push(`/video/${m.bvid}`);
      return;
    }
    if (m.dynId) {
      router.push(`/space/dynamic/${m.dynId}`);
      return;
    }
    if (m.aid > 0) {
      if (jumping) return;
      setJumping(true);
      try {
        const bvid = await getBvidByAid(m.aid);
        router.push(`/video/${bvid}`);
      } catch (e: any) {
        Alert.alert('打开失败', e?.message || '内容不存在或已被删除');
      } finally {
        setJumping(false);
      }
      return;
    }
    Alert.alert('提示', '该消息暂不支持跳转');
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title}>消息</Text>
      </View>

      <View style={styles.tabs}>
        {TABS.map((t) => {
          const on = tab === t.key;
          const count = unread[t.key];
          return (
            <Pressable key={t.key} style={styles.tab} onPress={() => setTab(t.key)}>
              <View style={styles.tabLabelWrap}>
                <Text style={[styles.tabText, on && styles.tabTextOn]}>{t.label}</Text>
                {count > 0 && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text>
                  </View>
                )}
              </View>
              <View style={[styles.tabLine, on && styles.tabLineOn]} />
            </Pressable>
          );
        })}
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      ) : error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : (
        <FlatList
          key={tab}
          data={items}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ paddingBottom: 40 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={colors.accent}
              colors={[colors.accent]}
              onRefresh={onRefresh}
            />
          }
          renderItem={({ item }) => <MessageRow item={item} onPress={() => openItem(item)} />}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="mail-open-outline" size={46} color={colors.faint} />
              <Text style={styles.emptyText}>暂时没有消息</Text>
            </View>
          }
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator style={{ marginVertical: 16 }} color={colors.accent} />
            ) : !hasMore && items.length > 0 ? (
              <Text style={styles.endText}>没有更多了</Text>
            ) : undefined
          }
        />
      )}
    </View>
  );
}

function MessageRow({ item, onPress }: { item: MsgItem; onPress: () => void }) {
  return (
    <Pressable style={styles.row} onPress={onPress}>
      {item.avatar ? (
        <Image source={{ uri: item.avatar }} style={styles.avatar} />
      ) : (
        <View style={[styles.avatar, styles.avatarIcon]}>
          <Ionicons name="notifications-outline" size={18} color={colors.accent} />
        </View>
      )}
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.uname} numberOfLines={1}>
            {item.uname || '系统通知'}
          </Text>
          <Text style={styles.time}>{timeAgo(item.time)}</Text>
        </View>
        {!!item.text && (
          <Text style={styles.text} numberOfLines={3}>
            {item.text}
          </Text>
        )}
        {!!item.title && (
          <View style={styles.source}>
            <Ionicons name="play-circle-outline" size={12} color={colors.faint} />
            <Text style={styles.sourceText} numberOfLines={1}>
              {item.title}
            </Text>
          </View>
        )}
      </View>
      <Ionicons name="chevron-forward" size={14} color={colors.faint} />
    </Pressable>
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
  tabs: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  tab: { flex: 1, alignItems: 'center' },
  tabLabelWrap: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingVertical: 10 },
  tabText: { color: colors.faint, fontSize: 13 },
  tabTextOn: { color: colors.text, fontWeight: '700' },
  tabLine: { height: 2, width: 20, borderRadius: 1, backgroundColor: 'transparent' },
  tabLineOn: { backgroundColor: colors.accent },
  badge: {
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.cardAlt,
  },
  avatarIcon: { alignItems: 'center', justifyContent: 'center' },
  rowBody: { flex: 1, gap: 4 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  uname: { color: colors.text, fontSize: 13, fontWeight: '600', flex: 1 },
  time: { color: colors.faint, fontSize: 10 },
  text: { color: colors.sub, fontSize: 13, lineHeight: 18 },
  source: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.card,
    borderRadius: radius.sm,
    paddingHorizontal: 6,
    paddingVertical: 4,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  sourceText: { color: colors.faint, fontSize: 11, flexShrink: 1 },
  empty: { alignItems: 'center', paddingTop: 70, gap: 8 },
  emptyText: { color: colors.faint, fontSize: 12 },
  errorText: { color: colors.sub, fontSize: 13, textAlign: 'center', marginTop: 40 },
  endText: { color: colors.faint, fontSize: 11, textAlign: 'center', paddingVertical: 16 },
});
