import React, { useCallback, useState } from 'react';
import { View, Text, Image, Pressable, StyleSheet, ScrollView, Alert } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../../theme';
import { useAuth } from '../../store/auth';
import { formatCount } from '../../utils/format';
import { getMsgUnread } from '../../api/bilibili';

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const { user, logout, refresh } = useAuth();
  const [unread, setUnread] = useState(0);

  // 每次切回「我的」页都刷新一次个人资料（简介/关注/粉丝/硬币会变动）
  useFocusEffect(
    useCallback(() => {
      refresh();
      getMsgUnread()
        .then((u) => setUnread(u.total))
        .catch(() => {});
    }, [refresh]),
  );

  const onLogout = () => {
    Alert.alert('退出登录', '确定要退出当前账号吗？', [
      { text: '取消', style: 'cancel' },
      { text: '退出', style: 'destructive', onPress: () => logout() },
    ]);
  };

  return (
    <ScrollView
      style={[styles.root, { paddingTop: insets.top }]}
      contentContainerStyle={{ paddingBottom: 40 }}
    >
      <View style={styles.pageHeader}>
        <Text style={styles.pageTitle}>我的</Text>
        {user && (
          <Pressable
            style={styles.mailBtn}
            onPress={() => router.push('/message')}
            hitSlop={10}
            accessibilityLabel="消息中心"
          >
            <Ionicons name="mail-outline" size={22} color={colors.text} />
            {unread > 0 && <View style={styles.redDot} />}
          </Pressable>
        )}
      </View>

      {user ? (
        <>
          <View style={styles.userCard}>
            <Image source={{ uri: user.face }} style={styles.avatar} />
            <View style={styles.userInfo}>
              <View style={styles.nameRow}>
                <Text style={styles.name} numberOfLines={1}>
                  {user.uname}
                </Text>
                {user.vipType > 0 && (
                  <View style={styles.vipBadge}>
                    <Text style={styles.vipText}>{user.vipType === 2 ? '年度大会员' : '大会员'}</Text>
                  </View>
                )}
              </View>
              <View style={styles.levelRow}>
                <View style={styles.levelBadge}>
                  <Text style={styles.levelText}>LV{user.level}</Text>
                </View>
                <Text style={styles.mid}>UID {user.mid}</Text>
              </View>
              <Text style={styles.sign} numberOfLines={1}>
                {user.sign || '这个人很懒，什么都没写'}
              </Text>
            </View>
          </View>

          <View style={styles.statsCard}>
            <Pressable
              style={styles.statItem}
              onPress={() => router.push(`/user/relation?type=following&mid=${user.mid}`)}
            >
              <Text style={styles.statNum}>{formatCount(user.following)}</Text>
              <Text style={styles.statLabel}>关注</Text>
            </Pressable>
            <View style={styles.divider} />
            <Pressable
              style={styles.statItem}
              onPress={() => router.push(`/user/relation?type=followers&mid=${user.mid}`)}
            >
              <Text style={styles.statNum}>{formatCount(user.follower)}</Text>
              <Text style={styles.statLabel}>粉丝</Text>
            </Pressable>
            <View style={styles.divider} />
            <View style={styles.statItem}>
              <Text style={styles.statNum}>{formatCount(user.coins)}</Text>
              <Text style={styles.statLabel}>硬币</Text>
            </View>
          </View>

          <View style={styles.gridCard}>
            <View style={styles.gridRow}>
              <Pressable style={styles.gridItem} onPress={() => router.push('/user/history')}>
                <Ionicons name="time-outline" size={22} color={colors.accent} />
                <Text style={styles.entryLabel}>历史</Text>
              </Pressable>
              <View style={styles.vDivider} />
              <Pressable style={styles.gridItem} onPress={() => router.push('/user/favorites')}>
                <Ionicons name="folder-open-outline" size={22} color={colors.accent} />
                <Text style={styles.entryLabel}>收藏</Text>
              </Pressable>
            </View>
            <View style={styles.hDivider} />
            <View style={styles.gridRow}>
              <Pressable style={styles.gridItem} onPress={() => router.push('/user/watchlater')}>
                <Ionicons name="bookmark-outline" size={22} color={colors.accent} />
                <Text style={styles.entryLabel}>稍后再看</Text>
              </Pressable>
              <View style={styles.vDivider} />
              <Pressable style={styles.gridItem} onPress={() => router.push('/user/downloads')}>
                <Ionicons name="cloud-download-outline" size={22} color={colors.accent} />
                <Text style={styles.entryLabel}>缓存</Text>
              </Pressable>
            </View>
          </View>

          <Pressable style={styles.logoutBtn} onPress={onLogout}>
            <Ionicons name="log-out-outline" size={18} color={colors.danger} />
            <Text style={styles.logoutText}>退出登录</Text>
          </Pressable>
        </>
      ) : (
        <View style={styles.guestCard}>
          <Ionicons name="person-circle-outline" size={72} color={colors.faint} />
          <Text style={styles.guestTitle}>尚未登录</Text>
          <Text style={styles.guestDesc}>登录后可以点赞、投币、收藏和查看账号信息</Text>
          <Pressable style={styles.loginBtn} onPress={() => router.push('/login')}>
            <Text style={styles.loginBtnText}>扫码登录</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.about}>
        <Text style={styles.aboutTitle}>关于</Text>
        <Text style={styles.aboutText}>
          这是一个第三方哔哩哔哩客户端，所有内容均来自哔哩哔哩公开接口，仅供学习交流使用。
        </Text>
        <Text style={styles.aboutText}>
          登录 Cookie 仅保存在本机，不会上传到任何第三方服务器。
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  pageTitle: {
    color: colors.text,
    fontSize: 21,
    fontWeight: '800',
    paddingTop: 6,
    paddingBottom: 14,
  },
  pageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  mailBtn: { paddingBottom: 14, paddingTop: 6, paddingLeft: 12 },
  redDot: {
    position: 'absolute',
    top: 5,
    right: -1,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
  userCard: {
    flexDirection: 'row',
    marginHorizontal: 16,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 16,
    alignItems: 'center',
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.cardAlt,
  },
  userInfo: { flex: 1, marginLeft: 14 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { color: colors.text, fontSize: 17, fontWeight: '700', maxWidth: '65%' },
  vipBadge: {
    backgroundColor: '#4B3A23',
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  vipText: { color: '#E8C27D', fontSize: 10 },
  levelRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  levelBadge: {
    backgroundColor: colors.accent,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  levelText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  mid: { color: colors.faint, fontSize: 11 },
  sign: { color: colors.sub, fontSize: 12, marginTop: 6 },
  statsCard: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingVertical: 14,
    alignItems: 'center',
  },
  statItem: { flex: 1, alignItems: 'center' },
  statNum: { color: colors.text, fontSize: 17, fontWeight: '700' },
  statLabel: { color: colors.faint, fontSize: 11, marginTop: 3 },
  divider: { width: StyleSheet.hairlineWidth, height: 26, backgroundColor: colors.border },
  gridCard: {
    marginHorizontal: 16,
    marginTop: 12,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  gridRow: { flexDirection: 'row', alignItems: 'center' },
  gridItem: { flex: 1, alignItems: 'center', paddingVertical: 14 },
  vDivider: { width: StyleSheet.hairlineWidth, height: 26, backgroundColor: colors.border },
  hDivider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  entryLabel: { color: colors.sub, fontSize: 11, marginTop: 5 },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginHorizontal: 16,
    marginTop: 20,
    height: 46,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  logoutText: { color: colors.danger, fontSize: 14, fontWeight: '600' },
  guestCard: {
    marginHorizontal: 16,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingVertical: 32,
    alignItems: 'center',
  },
  guestTitle: { color: colors.text, fontSize: 17, fontWeight: '700', marginTop: 10 },
  guestDesc: {
    color: colors.faint,
    fontSize: 12,
    marginTop: 6,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  loginBtn: {
    marginTop: 18,
    backgroundColor: colors.accent,
    paddingHorizontal: 32,
    paddingVertical: 10,
    borderRadius: 20,
  },
  loginBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  about: { marginHorizontal: 16, marginTop: 28 },
  aboutTitle: { color: colors.sub, fontSize: 13, fontWeight: '600', marginBottom: 8 },
  aboutText: { color: colors.faint, fontSize: 11, lineHeight: 18, marginTop: 4 },
});
