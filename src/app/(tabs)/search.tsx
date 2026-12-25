import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  StyleSheet,
  Pressable,
  Alert,
  Keyboard,
  ActivityIndicator,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../../theme';
import {
  searchVideos,
  VideoItem,
  SearchOrder,
  SearchDuration,
} from '../../api/bilibili';
import VideoRow from '../../components/VideoRow';
import { EmptyState, FooterHint, LoadingFooter } from '../../components/ListStates';

const HISTORY_KEY = 'bilimobile.searchHistory';
const HOT_WORDS = [
  '原神',
  '崩坏：星穹铁道',
  '英雄联盟',
  '2026全球总决赛',
  '罗翔说刑法',
  '鬼畜',
  '新番',
  '音乐现场',
  '美食探店',
  '数码评测',
];

const ORDERS: { key: SearchOrder; label: string }[] = [
  { key: 'totalrank', label: '综合' },
  { key: 'click', label: '播放多' },
  { key: 'pubdate', label: '最新' },
  { key: 'dm', label: '弹幕多' },
  { key: 'stow', label: '收藏多' },
];

const DURATIONS: { key: SearchDuration; label: string }[] = [
  { key: '0', label: '全部时长' },
  { key: '4', label: '10 分钟内' },
  { key: '1', label: '10-30 分钟' },
  { key: '2', label: '30-60 分钟' },
  { key: '3', label: '60 分钟以上' },
];

export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [activeKeyword, setActiveKeyword] = useState('');
  const [order, setOrder] = useState<SearchOrder>('totalrank');
  const [duration, setDuration] = useState<SearchDuration>('0');
  const [items, setItems] = useState<VideoItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const pageRef = useRef(1);
  const seqRef = useRef(0);

  useEffect(() => {
    AsyncStorage.getItem(HISTORY_KEY)
      .then((raw) => {
        if (raw) setHistory(JSON.parse(raw));
      })
      .catch(() => {});
  }, []);

  const saveHistory = (kw: string) => {
    setHistory((prev) => {
      const next = [kw, ...prev.filter((x) => x !== kw)].slice(0, 12);
      AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  const runSearch = async (
    kw: string,
    page: number,
    replace: boolean,
    o: SearchOrder = order,
    d: SearchDuration = duration,
  ) => {
    const id = ++seqRef.current;
    if (replace) {
      setLoading(true);
      setItems([]);
      setTotal(0);
      pageRef.current = 1;
    } else {
      setLoadingMore(true);
    }
    try {
      const res = await searchVideos(kw, page, o, d);
      if (id !== seqRef.current) return;
      setTotal(res.total);
      pageRef.current = page;
      setHasMore(res.items.length >= 20 && page < 50);
      setItems((prev) => (replace ? res.items : prev.concat(res.items)));
    } catch (e: any) {
      if (id === seqRef.current) {
        Alert.alert('搜索失败', e?.message || '请稍后再试');
      }
    } finally {
      if (id === seqRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  const submit = (kw: string = query) => {
    const k = kw.trim();
    if (!k) return;
    Keyboard.dismiss();
    setQuery(k);
    setActiveKeyword(k);
    saveHistory(k);
    runSearch(k, 1, true);
  };

  const changeOrder = (o: SearchOrder) => {
    setOrder(o);
    if (activeKeyword) runSearch(activeKeyword, 1, true, o, duration);
  };

  const changeDuration = (d: SearchDuration) => {
    setDuration(d);
    if (activeKeyword) runSearch(activeKeyword, 1, true, order, d);
  };

  const loadMore = () => {
    if (!hasMore || loadingMore || loading) return;
    runSearch(activeKeyword, pageRef.current + 1, false);
  };

  const showIdle = !activeKeyword;

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.searchBar}>
        <View style={styles.inputWrap}>
          <Ionicons name="search" size={16} color={colors.faint} />
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            placeholder="搜索视频、UP主"
            placeholderTextColor={colors.faint}
            returnKeyType="search"
            onSubmitEditing={() => submit()}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {!!query && (
            <Pressable onPress={() => setQuery('')} hitSlop={8}>
              <Ionicons name="close-circle" size={16} color={colors.faint} />
            </Pressable>
          )}
        </View>
        <Pressable style={styles.searchBtn} onPress={() => submit()}>
          <Text style={styles.searchBtnText}>搜索</Text>
        </Pressable>
      </View>

      {showIdle ? (
        <View style={styles.idle}>
          {history.length > 0 && (
            <>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>搜索历史</Text>
                <Pressable
                  onPress={() => {
                    setHistory([]);
                    AsyncStorage.removeItem(HISTORY_KEY).catch(() => {});
                  }}
                  hitSlop={8}
                >
                  <Ionicons name="trash-outline" size={16} color={colors.faint} />
                </Pressable>
              </View>
              <View style={styles.chips}>
                {history.map((h) => (
                  <Pressable key={h} style={styles.chip} onPress={() => submit(h)}>
                    <Text style={styles.chipText}>{h}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>热门搜索</Text>
          </View>
          <View style={styles.hotList}>
            {HOT_WORDS.map((w, i) => (
              <Pressable key={w} style={styles.hotItem} onPress={() => submit(w)}>
                <Text style={styles.hotIndex}>{i + 1}</Text>
                <Text style={styles.hotText} numberOfLines={1}>
                  {w}
                </Text>
                {i < 3 && <Ionicons name="flame" size={13} color={colors.accent} />}
              </Pressable>
            ))}
          </View>
        </View>
      ) : (
        <>
          <View style={styles.filters}>
            <FlatList
              horizontal
              data={[
                ...ORDERS.map((o) => ({ type: 'order' as const, ...o })),
                ...DURATIONS.map((d) => ({ type: 'duration' as const, ...d })),
              ]}
              keyExtractor={(x) => x.type + x.key}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
              renderItem={({ item, index }) => {
                const active =
                  item.type === 'order' ? order === item.key : duration === item.key;
                return (
                  <Pressable
                    style={[styles.filterChip, active && styles.filterChipActive]}
                    onPress={() =>
                      item.type === 'order'
                        ? changeOrder(item.key as SearchOrder)
                        : changeDuration(item.key as SearchDuration)
                    }
                  >
                    <Text style={[styles.filterText, active && styles.filterTextActive]}>
                      {item.label}
                    </Text>
                  </Pressable>
                );
              }}
            />
          </View>

          <FlatList
            data={items}
            keyExtractor={(item, i) => `${item.bvid}-${i}`}
            renderItem={({ item }) => (
              <VideoRow
                item={item}
                onPress={() =>
                  router.push({ pathname: '/video/[bvid]', params: { bvid: item.bvid } })
                }
              />
            )}
            contentContainerStyle={{ paddingBottom: 20 }}
            onEndReached={loadMore}
            onEndReachedThreshold={0.4}
            ListHeaderComponent={
              items.length > 0 ? (
                <Text style={styles.resultCount}>共找到 {total} 个视频</Text>
              ) : undefined
            }
            ListEmptyComponent={
              loading ? (
                <ActivityIndicator style={{ marginTop: 60 }} color={colors.accent} />
              ) : (
                <EmptyState icon="sad-outline" title="没有找到相关视频" desc="换个关键词试试" />
              )
            }
            ListFooterComponent={
              loadingMore ? (
                <LoadingFooter />
              ) : items.length > 0 && !hasMore ? (
                <FooterHint text="没有更多结果了" />
              ) : undefined
            }
            keyboardShouldPersistTaps="handled"
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 10,
  },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingHorizontal: 12,
    height: 38,
    gap: 6,
  },
  input: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    paddingVertical: 0,
  },
  searchBtn: {
    paddingHorizontal: 14,
    height: 38,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  idle: { flex: 1 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginTop: 14,
    marginBottom: 10,
  },
  sectionTitle: { color: colors.text, fontSize: 14, fontWeight: '600' },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 16,
    gap: 8,
  },
  chip: {
    backgroundColor: colors.card,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipText: { color: colors.sub, fontSize: 12 },
  hotList: { paddingHorizontal: 16 },
  hotItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  hotIndex: { color: colors.faint, fontSize: 13, width: 16 },
  hotText: { color: colors.text, fontSize: 14, flex: 1 },
  filters: {
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: colors.card,
  },
  filterChipActive: { backgroundColor: colors.accent },
  filterText: { color: colors.sub, fontSize: 12 },
  filterTextActive: { color: '#fff', fontWeight: '600' },
  resultCount: {
    color: colors.faint,
    fontSize: 11,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
});
