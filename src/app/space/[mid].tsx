import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Image,
  Pressable,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  RefreshControl,
  useWindowDimensions,
  Alert,
} from 'react-native';
import { router, useLocalSearchParams, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../../theme';
import VideoCard from '../../components/VideoCard';
import { formatCount, formatDate } from '../../utils/format';
import {
  getSpaceInfo,
  getSpaceVideos,
  getSpaceCollections,
  getSpaceDynamics,
  isFollowing,
  setFollow,
  currentUserId,
  SpaceUser,
  SpaceCollection,
  SpaceDynamic,
  VideoItem,
} from '../../api/bilibili';

type TabKey = 'video' | 'collection' | 'dynamic';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'video', label: '视频' },
  { key: 'collection', label: '合集' },
  { key: 'dynamic', label: '动态' },
];

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export default function SpaceScreen() {
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const params = useLocalSearchParams<{ mid?: string }>();
  const mid = Number(params.mid ?? 0);
  const cardW = (winW - 16 * 2 - 10) / 2;

  const [info, setInfo] = useState<SpaceUser | null>(null);
  const [infoLoading, setInfoLoading] = useState(true);
  const [infoError, setInfoError] = useState('');

  const [tab, setTab] = useState<TabKey>('video');

  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [videoPn, setVideoPn] = useState(1);
  const [videoMore, setVideoMore] = useState(true);

  const [collections, setCollections] = useState<SpaceCollection[]>([]);
  const [colLoaded, setColLoaded] = useState(false);

  const [dynamics, setDynamics] = useState<SpaceDynamic[]>([]);
  const [dynOffset, setDynOffset] = useState('');
  const [dynMore, setDynMore] = useState(true);

  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [listError, setListError] = useState('');

  const [followed, setFollowed] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);

  const isSelf = mid > 0 && mid === currentUserId();

  const loadInfo = useCallback(async () => {
    setInfoLoading(true);
    try {
      const u = await getSpaceInfo(mid);
      setInfo(u);
      setInfoError('');
    } catch (e: any) {
      setInfoError(e?.message || '加载失败');
    } finally {
      setInfoLoading(false);
    }
  }, [mid]);

  const loadVideos = useCallback(
    async (pn: number) => {
      const r = await getSpaceVideos(mid, pn);
      setVideos((prev) => (pn === 1 ? r.items : [...prev, ...r.items]));
      setVideoPn(pn);
      setVideoMore(r.hasMore);
    },
    [mid],
  );

  useEffect(() => {
    if (!mid) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setListError('');
    loadInfo();
    loadVideos(1).catch((e: any) => setListError(e?.message || '加载失败'));
    isFollowing(mid).then(setFollowed).catch(() => {});
  }, [mid, loadInfo, loadVideos]);

  /* 合集 / 动态按需加载，只拉一次 */
  useEffect(() => {
    if (!mid) return;
    if (tab === 'collection' && !colLoaded) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setListError('');
      getSpaceCollections(mid)
        .then(setCollections)
        .catch((e: any) => setListError(e?.message || '加载失败'))
        .finally(() => setColLoaded(true));
    }
    if (tab === 'dynamic' && dynamics.length === 0 && dynMore) {
      setListError('');
      getSpaceDynamics(mid, '')
        .then((r) => {
          setDynamics(r.items);
          setDynOffset(r.offset);
          setDynMore(r.hasMore);
        })
        .catch((e: any) => setListError(e?.message || '加载失败'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, mid]);

  const loadMore = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      if (tab === 'video' && videoMore) {
        await loadVideos(videoPn + 1);
      } else if (tab === 'dynamic' && dynMore) {
        const r = await getSpaceDynamics(mid, dynOffset);
        setDynamics((prev) => {
          const seen = new Set(prev.map((d) => d.id));
          return [...prev, ...r.items.filter((d) => !seen.has(d.id))];
        });
        setDynOffset(r.offset);
        setDynMore(r.hasMore);
      }
    } catch {
      // 静默失败，下次滚动再试
    } finally {
      setLoadingMore(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await loadInfo();
      if (tab === 'video') {
        setVideoMore(true);
        await loadVideos(1);
      } else if (tab === 'collection') {
        setCollections(await getSpaceCollections(mid));
        setColLoaded(true);
      } else {
        const r = await getSpaceDynamics(mid, '');
        setDynamics(r.items);
        setDynOffset(r.offset);
        setDynMore(r.hasMore);
      }
      setListError('');
    } catch (e: any) {
      setListError(e?.message || '加载失败');
    } finally {
      setRefreshing(false);
    }
  };

  const toggleFollow = async () => {
    if (followBusy) return;
    setFollowBusy(true);
    try {
      await setFollow(mid, !followed);
      setFollowed(!followed);
    } catch (e: any) {
      Alert.alert('操作失败', e?.message || '请先登录');
    } finally {
      setFollowBusy(false);
    }
  };

  const rows = useMemo(() => {
    if (tab === 'video') return chunk(videos, 2);
    if (tab === 'collection') return collections;
    return dynamics;
  }, [tab, videos, collections, dynamics]);

  const openCollection = (c: SpaceCollection) => {
    router.push(
      `/space/collection?mid=${mid}&kind=${c.kind}&id=${c.id}&title=${encodeURIComponent(c.title)}`,
    );
  };

  const header = (
    <View>
      {info ? (
        <View style={styles.profile}>
          <View style={styles.avatarRow}>
            <Image source={{ uri: info.face }} style={styles.avatar} />
            <View style={styles.nameBox}>
              <View style={styles.nameRow}>
                <Text style={styles.name} numberOfLines={1}>
                  {info.name}
                </Text>
                <View style={styles.levelBadge}>
                  <Text style={styles.levelText}>LV{info.level}</Text>
                </View>
                {info.vipType > 0 && (
                  <View style={styles.vipBadge}>
                    <Text style={styles.vipText}>{info.vipType === 2 ? '年度大会员' : '大会员'}</Text>
                  </View>
                )}
              </View>
              <Text style={styles.sign} numberOfLines={2}>
                {info.sign || '这个人很懒，什么都没写'}
              </Text>
            </View>
          </View>

          <View style={styles.statsRow}>
            <Pressable
              style={styles.statItem}
              onPress={() => router.push(`/user/relation?type=following&mid=${mid}`)}
            >
              <Text style={styles.statNum}>{formatCount(info.following)}</Text>
              <Text style={styles.statLabel}>关注</Text>
            </Pressable>
            <Pressable
              style={styles.statItem}
              onPress={() => router.push(`/user/relation?type=followers&mid=${mid}`)}
            >
              <Text style={styles.statNum}>{formatCount(info.follower)}</Text>
              <Text style={styles.statLabel}>粉丝</Text>
            </Pressable>
            <View style={styles.statItem}>
              <Text style={styles.statNum}>{formatCount(info.likes)}</Text>
              <Text style={styles.statLabel}>获赞</Text>
            </View>
            <View style={styles.statItem}>
              <Text style={styles.statNum}>{formatCount(info.archiveCount)}</Text>
              <Text style={styles.statLabel}>投稿</Text>
            </View>
          </View>

          {!isSelf && (
            <Pressable
              style={[styles.followBtn, followed && styles.followBtnOn]}
              onPress={toggleFollow}
              disabled={followBusy}
            >
              <Ionicons
                name={followed ? 'checkmark' : 'add'}
                size={15}
                color={followed ? colors.faint : '#fff'}
              />
              <Text style={[styles.followText, followed && styles.followTextOn]}>
                {followed ? '已关注' : '关注'}
              </Text>
            </Pressable>
          )}
        </View>
      ) : infoLoading ? (
        <View style={styles.infoPlaceholder}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <Text style={styles.errorText}>{infoError || 'UP 主信息加载失败'}</Text>
      )}

      <View style={styles.tabs}>
        {TABS.map((t) => (
          <Pressable key={t.key} style={styles.tabItem} onPress={() => setTab(t.key)}>
            <Text style={[styles.tabText, tab === t.key && styles.tabTextOn]}>{t.label}</Text>
            <View style={[styles.tabLine, tab === t.key && styles.tabLineOn]} />
          </Pressable>
        ))}
      </View>

      {!!listError && <Text style={styles.errorText}>{listError}</Text>}
    </View>
  );

  const renderItem = ({ item }: { item: any }) => {
    if (tab === 'video') {
      return (
        <View style={styles.gridRow}>
          {item.map((v: VideoItem) => (
            <VideoCard
              key={v.bvid}
              item={v}
              width={cardW}
              onPress={() => router.push(`/video/${v.bvid}`)}
            />
          ))}
          {item.length === 1 && <View style={{ width: cardW }} />}
        </View>
      );
    }
    if (tab === 'collection') {
      const c = item as SpaceCollection;
      return (
        <Pressable
          style={({ pressed }) => [styles.colRow, pressed && { opacity: 0.7 }]}
          onPress={() => openCollection(c)}
        >
          <View style={styles.colCoverWrap}>
            {c.cover ? (
              <Image source={{ uri: c.cover }} style={styles.colCover} resizeMode="cover" />
            ) : (
              <Ionicons name="albums-outline" size={22} color={colors.faint} />
            )}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.colTitle} numberOfLines={1}>
              {c.title}
            </Text>
            <Text style={styles.colCount}>
              {c.count} 个视频 · {c.kind === 'season' ? '合集' : '系列'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.faint} />
        </Pressable>
      );
    }
    const d = item as SpaceDynamic;
    return (
      <Pressable
        style={({ pressed }) => [styles.dynCard, pressed && { opacity: 0.8 }]}
        onPress={() => router.push(`/space/dynamic/${d.id}`)}
      >
        <Text style={styles.dynTime}>{formatDate(d.pubTime)}</Text>
        {!!d.text && <Text style={styles.dynText}>{d.text}</Text>}
        {d.archive && (
          <Pressable
            style={({ pressed }) => [styles.dynVideo, pressed && { opacity: 0.7 }]}
            onPress={() => router.push(`/video/${d.archive!.bvid}`)}
          >
            <Image source={{ uri: d.archive.cover }} style={styles.dynCover} resizeMode="cover" />
            <View style={{ flex: 1 }}>
              <Text style={styles.dynVideoTitle} numberOfLines={2}>
                {d.archive.title}
              </Text>
              <Text style={styles.dynVideoMeta}>{formatCount(d.archive.play)} 播放</Text>
            </View>
          </Pressable>
        )}
      </Pressable>
    );
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {info?.name || 'UP 主主页'}
        </Text>
      </View>

      <FlatList
        key={tab}
        data={rows as any[]}
        keyExtractor={(item: any, i) =>
          tab === 'video' ? `row-${i}` : String(item.id ?? item.bvid ?? i)
        }
        renderItem={renderItem}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: 40 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.faint}
            colors={[colors.accent]}
          />
        }
        onEndReachedThreshold={0.4}
        onEndReached={loadMore}
        ListFooterComponent={
          loadingMore ? (
            <ActivityIndicator style={{ marginVertical: 16 }} color={colors.accent} />
          ) : tab === 'video' && !videoMore && videos.length > 0 ? (
            <Text style={styles.endText}>没有更多了</Text>
          ) : tab === 'dynamic' && !dynMore && dynamics.length > 0 ? (
            <Text style={styles.endText}>没有更多了</Text>
          ) : undefined
        }
        ListEmptyComponent={
          !infoLoading && !listError ? (
            <Text style={styles.emptyText}>
              {tab === 'video' ? '还没有投稿' : tab === 'collection' ? '还没有合集' : '还没有动态'}
            </Text>
          ) : undefined
        }
      />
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
  headerTitle: { color: colors.text, fontSize: 17, fontWeight: '700', flex: 1 },

  profile: { paddingHorizontal: 16, paddingBottom: 4 },
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.cardAlt,
  },
  nameBox: { flex: 1, gap: 5 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { color: colors.text, fontSize: 17, fontWeight: '700', flexShrink: 1 },
  levelBadge: {
    paddingHorizontal: 4,
    borderRadius: 3,
    backgroundColor: 'rgba(255,102,153,0.18)',
  },
  levelText: { color: colors.accent, fontSize: 9, fontWeight: '700' },
  vipBadge: { paddingHorizontal: 4, borderRadius: 3, backgroundColor: 'rgba(251,114,153,0.2)' },
  vipText: { color: colors.accent, fontSize: 9, fontWeight: '600' },
  sign: { color: colors.faint, fontSize: 12, lineHeight: 17 },

  statsRow: { flexDirection: 'row', marginTop: 14 },
  statItem: { flex: 1, alignItems: 'center', gap: 3 },
  statNum: { color: colors.text, fontSize: 15, fontWeight: '700' },
  statLabel: { color: colors.faint, fontSize: 11 },

  followBtn: {
    marginTop: 12,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 18,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: colors.accent,
  },
  followBtnOn: { backgroundColor: colors.card },
  followText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  followTextOn: { color: colors.faint },

  infoPlaceholder: { paddingVertical: 30, alignItems: 'center' },
  errorText: { color: colors.sub, fontSize: 12, textAlign: 'center', paddingVertical: 12 },

  tabs: { flexDirection: 'row', marginTop: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  tabItem: { flex: 1, alignItems: 'center', paddingTop: 8, gap: 7 },
  tabText: { color: colors.faint, fontSize: 13, fontWeight: '600' },
  tabTextOn: { color: colors.text },
  tabLine: { height: 2, width: 24, borderRadius: 1, backgroundColor: 'transparent' },
  tabLineOn: { backgroundColor: colors.accent },

  gridRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 10,
  },

  colRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  colCoverWrap: {
    width: 96,
    height: 60,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.cardAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colCover: { width: '100%', height: '100%' },
  colTitle: { color: colors.text, fontSize: 14, fontWeight: '600' },
  colCount: { color: colors.faint, fontSize: 11, marginTop: 6 },

  dynCard: {
    marginHorizontal: 16,
    marginTop: 12,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    gap: 8,
  },
  dynTime: { color: colors.faint, fontSize: 11 },
  dynText: { color: colors.text, fontSize: 13, lineHeight: 20 },
  dynVideo: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: colors.cardAlt,
    borderRadius: radius.sm,
    padding: 8,
  },
  dynCover: { width: 96, height: 60, borderRadius: radius.sm, backgroundColor: colors.bg },
  dynVideoTitle: { color: colors.text, fontSize: 12, lineHeight: 17 },
  dynVideoMeta: { color: colors.faint, fontSize: 11, marginTop: 6 },

  endText: { color: colors.faint, fontSize: 11, textAlign: 'center', paddingVertical: 16 },
  emptyText: { color: colors.faint, fontSize: 12, textAlign: 'center', paddingVertical: 40 },
});
