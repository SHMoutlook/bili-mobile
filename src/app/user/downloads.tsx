import React, { useEffect } from 'react';
import { View, Text, Image, Pressable, StyleSheet, FlatList, Alert } from 'react-native';
import { router, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../../theme';
import {
  DownloadItem,
  availableDiskSpace,
  hydrateDownloads,
  pauseAllDownloads,
  pauseDownload,
  removeDownload,
  resumeAllDownloads,
  resumeDownload,
  retryDownload,
  useDownloads,
} from '../../utils/downloads';

function formatSize(bytes: number): string {
  if (!bytes) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export default function DownloadsScreen() {
  const insets = useSafeAreaInsets();
  const items = useDownloads();

  useEffect(() => {
    hydrateDownloads();
  }, []);

  const onDelete = (item: DownloadItem) => {
    Alert.alert('删除缓存', `确定删除「${item.title}」的本地缓存吗？`, [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => removeDownload(item.id) },
    ]);
  };

  const total = items.reduce((sum, it) => sum + (it.state === 'done' ? it.bytes : 0), 0);
  const hasDownloading = items.some((it) => it.state === 'downloading');
  const hasPaused = items.some((it) => it.state === 'paused');

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={8} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title}>缓存</Text>
        {hasDownloading && (
          <Pressable onPress={pauseAllDownloads} hitSlop={8} style={styles.headerBtn}>
            <Ionicons name="pause-circle-outline" size={20} color={colors.sub} />
          </Pressable>
        )}
        {hasPaused && (
          <Pressable onPress={resumeAllDownloads} hitSlop={8} style={styles.headerBtn}>
            <Ionicons name="play-circle-outline" size={20} color={colors.accent} />
          </Pressable>
        )}
        <Text style={styles.total}>{items.length ? formatSize(total) : ''}</Text>
      </View>

      {items.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="cloud-download-outline" size={54} color={colors.faint} />
          <Text style={styles.emptyText}>还没有缓存任何视频</Text>
          <Text style={styles.emptyHint}>在视频页点「缓存」即可保存到本机</Text>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(it) => it.id}
          contentContainerStyle={{ paddingBottom: 40 }}
          renderItem={({ item }) => (
            <DownloadRow item={item} onDelete={() => onDelete(item)} />
          )}
          ListFooterComponent={
            <View style={styles.footer}>
              <Text style={styles.footerText}>
                已占用 {formatSize(items.reduce((sum, it) => sum + it.bytes, 0))}
              </Text>
              <Text style={styles.footerText}>可用空间 {formatSize(availableDiskSpace())}</Text>
            </View>
          }
        />
      )}
    </View>
  );
}

function DownloadRow({ item, onDelete }: { item: DownloadItem; onDelete: () => void }) {
  const active = item.state === 'downloading' || item.state === 'paused';
  const pct = active
    ? item.total > 0
      ? Math.min(100, Math.round((item.bytes / item.total) * 100))
      : null
    : 0;

  const statusText =
    item.state === 'done'
      ? item.qualityLabel
      : item.state === 'downloading'
        ? pct === null
          ? `缓存中 ${formatSize(item.bytes)}`
          : `缓存中 ${pct}%`
        : item.state === 'paused'
          ? `已暂停${pct === null ? '' : ` ${pct}%`}`
          : `失败：${item.error || '未知错误'}`;

  return (
    <Pressable
      style={styles.row}
      onPress={() => item.state === 'done' && router.push(`/video/${item.bvid}`)}
      onLongPress={onDelete}
    >
      <View style={styles.thumbWrap}>
        <Image source={{ uri: item.cover }} style={styles.thumb} />
        {active && (
          <View style={styles.thumbMask}>
            <Ionicons
              name={item.state === 'paused' ? 'pause-circle' : 'arrow-down-circle'}
              size={22}
              color="#fff"
            />
          </View>
        )}
      </View>

      <View style={styles.info}>
        <Text style={styles.rowTitle} numberOfLines={2}>
          {item.title}
        </Text>
        <Text style={styles.rowSub} numberOfLines={1}>
          {item.owner}
        </Text>
        <Text
          style={[
            styles.rowStatus,
            item.state === 'failed' && { color: colors.danger },
            item.state === 'done' && { color: colors.green },
          ]}
          numberOfLines={1}
        >
          {statusText}
          {item.state === 'done' ? ` · ${formatSize(item.bytes)}` : ''}
        </Text>

        {active && pct !== null && (
          <View style={styles.progressTrack}>
            <View style={[styles.progressBar, { width: `${pct}%` }]} />
          </View>
        )}
      </View>

      <View style={styles.rowActions}>
        {item.state === 'downloading' && (
          <Pressable onPress={() => pauseDownload(item.id)} hitSlop={8} style={styles.actionBtn}>
            <Ionicons name="pause-circle-outline" size={20} color={colors.sub} />
          </Pressable>
        )}
        {item.state === 'paused' && (
          <Pressable onPress={() => resumeDownload(item.id)} hitSlop={8} style={styles.actionBtn}>
            <Ionicons name="play-circle-outline" size={20} color={colors.accent} />
          </Pressable>
        )}
        {item.state === 'failed' && (
          <Pressable onPress={() => retryDownload(item)} hitSlop={8} style={styles.actionBtn}>
            <Ionicons name="refresh-circle-outline" size={20} color={colors.sub} />
          </Pressable>
        )}
        <Pressable style={styles.deleteBtn} onPress={onDelete} hitSlop={8}>
          <Ionicons name="trash-outline" size={18} color={colors.faint} />
        </Pressable>
      </View>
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
  headerBtn: { padding: 2 },
  title: { color: colors.text, fontSize: 17, fontWeight: '700', flex: 1 },
  total: { color: colors.faint, fontSize: 12 },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  footerText: { color: colors.faint, fontSize: 11 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingBottom: 80 },
  emptyText: { color: colors.sub, fontSize: 14, marginTop: 4 },
  emptyHint: { color: colors.faint, fontSize: 12 },
  row: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
    alignItems: 'flex-start',
  },
  thumbWrap: { width: 104, height: 59, borderRadius: radius.sm, overflow: 'hidden' },
  thumb: { width: '100%', height: '100%', backgroundColor: colors.cardAlt },
  thumbMask: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: { flex: 1, gap: 3 },
  rowTitle: { color: colors.text, fontSize: 13, lineHeight: 18 },
  rowSub: { color: colors.faint, fontSize: 11 },
  rowStatus: { color: colors.sub, fontSize: 11 },
  progressTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.cardAlt,
    overflow: 'hidden',
    marginTop: 2,
  },
  progressBar: { height: '100%', backgroundColor: colors.accent },
  rowActions: { alignItems: 'center', gap: 6 },
  actionBtn: { padding: 2 },
  deleteBtn: { padding: 4, marginTop: 2 },
});
