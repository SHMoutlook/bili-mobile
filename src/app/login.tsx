import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { WebView } from 'react-native-webview';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../theme';
import { createQrLogin, pollQrLogin, QrLoginInfo, QrState } from '../api/bilibili';
import { setAuthCookies, UA } from '../api/client';
import { flushWebCookie, getWebCookie, parseCookieHeader } from '../../modules/bili-cookie';
import { useAuth } from '../store/auth';

/** WebView 官方登录页读回来的登录 cookie 字段 */
const AUTH_COOKIE_KEYS = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid'];

type Mode = 'qr' | 'account';

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const { refresh } = useAuth();
  const [mode, setMode] = useState<Mode>('qr');
  const [qr, setQr] = useState<QrLoginInfo | null>(null);
  const [state, setState] = useState<QrState | 'loading'>('loading');
  const [message, setMessage] = useState('正在生成二维码…');
  const [syncing, setSyncing] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const aliveRef = useRef(true);
  const triedRef = useRef(false);

  const stopTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const loadQr = useCallback(async () => {
    stopTimer();
    setQr(null);
    setState('loading');
    setMessage('正在生成二维码…');
    try {
      const info = await createQrLogin();
      if (!aliveRef.current) return;
      setQr(info);
      setState('waiting');
      setMessage('请使用哔哩哔哩手机客户端扫码');

      let polling = false;
      timerRef.current = setInterval(async () => {
        if (polling) return;
        polling = true;
        try {
          const res = await pollQrLogin(info.key);
          if (!aliveRef.current) return;
          if (res.state === 'success') {
            stopTimer();
            setState('success');
            setMessage('登录成功');
            await refresh();
            setTimeout(() => {
              if (aliveRef.current) router.back();
            }, 800);
            return;
          }
          if (res.state === 'expired') {
            stopTimer();
            setState('expired');
            setMessage('二维码已失效，请刷新');
            return;
          }
          setState(res.state);
          setMessage(res.message);
        } catch {
          // 网络抖动时继续轮询
        } finally {
          polling = false;
        }
      }, 2000);
    } catch (e: any) {
      setState('expired');
      setMessage('二维码生成失败');
      Alert.alert('登录失败', e?.message || '请稍后重试');
    }
  }, [refresh]);

  useEffect(() => {
    aliveRef.current = true;
    loadQr();
    return () => {
      aliveRef.current = false;
      stopTimer();
    };
  }, [loadQr]);

  const switchMode = (m: Mode) => {
    if (m === mode) return;
    setMode(m);
    if (m === 'account') {
      stopTimer();
    } else if (!qr || state === 'expired') {
      loadQr();
    }
  };

  /** 从 WebView 的 CookieManager 取出登录态，写入本地 cookie jar */
  const finishWebLogin = useCallback(
    async (silent: boolean) => {
      if (syncing) return;
      setSyncing(true);
      try {
        // WebView 的登录态存在系统 CookieManager 里（SESSDATA 是 HttpOnly，JS 读不到），
        // 走原生模块取回来；主站和 passport 域各取一次再合并，避免域名差异漏字段。
        const rawMain = await getWebCookie('https://www.bilibili.com');
        const rawPassport = await getWebCookie('https://passport.bilibili.com');
        const merged = { ...parseCookieHeader(rawMain), ...parseCookieHeader(rawPassport) };
        const pick: Record<string, string> = {};
        for (const name of AUTH_COOKIE_KEYS) {
          if (merged[name]) pick[name] = merged[name];
        }
        if (!pick.SESSDATA) {
          if (!silent) {
            Alert.alert('还没登录成功', '请先在页面里用账号密码或短信验证码完成登录');
          }
          return;
        }
        setAuthCookies(pick);
        await flushWebCookie();
        await refresh();
        router.back();
      } catch (e: any) {
        if (!silent) Alert.alert('读取登录信息失败', e?.message || '请重试');
      } finally {
        setSyncing(false);
      }
    },
    [refresh, syncing],
  );

  /** 官方登录成功后会自动跳回主站，此时浏览器 Cookie 里已经有 SESSDATA */
  const handleNav = (nav: { url?: string }) => {
    const u = nav?.url || '';
    if (!u) return;
    if (!u.startsWith('https://www.bilibili.com') && !u.startsWith('https://m.bilibili.com')) return;
    if (triedRef.current) return;
    triedRef.current = true;
    finishWebLogin(true).finally(() => {
      triedRef.current = false;
    });
  };

  const statusColor =
    state === 'scanned'
      ? colors.green
      : state === 'success'
        ? colors.green
        : state === 'expired'
          ? colors.danger
          : colors.sub;

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={styles.title}>登录</Text>
        <Pressable onPress={() => router.back()} hitSlop={12} style={styles.close}>
          <Ionicons name="close" size={24} color={colors.text} />
        </Pressable>
      </View>

      <View style={styles.tabs}>
        <Pressable style={[styles.tab, mode === 'qr' && styles.tabActive]} onPress={() => switchMode('qr')}>
          <Ionicons name="qr-code-outline" size={15} color={mode === 'qr' ? colors.text : colors.sub} />
          <Text style={[styles.tabText, mode === 'qr' && styles.tabTextActive]}>扫码登录</Text>
        </Pressable>
        <Pressable
          style={[styles.tab, mode === 'account' && styles.tabActive]}
          onPress={() => switchMode('account')}
        >
          <Ionicons name="person-outline" size={15} color={mode === 'account' ? colors.text : colors.sub} />
          <Text style={[styles.tabText, mode === 'account' && styles.tabTextActive]}>账号登录</Text>
        </Pressable>
      </View>

      {mode === 'qr' ? (
        <>
          <View style={styles.content}>
            <View style={styles.qrCard}>
              {qr ? (
                <View style={styles.qrInner}>
                  <QRCode value={qr.url} size={200} backgroundColor="#fff" color="#111" />
                  {state === 'expired' && (
                    <Pressable style={styles.mask} onPress={loadQr}>
                      <Ionicons name="refresh" size={26} color="#fff" />
                      <Text style={styles.maskText}>点击刷新</Text>
                    </Pressable>
                  )}
                  {state === 'success' && (
                    <View style={styles.mask}>
                      <Ionicons name="checkmark-circle" size={36} color={colors.green} />
                      <Text style={styles.maskText}>登录成功</Text>
                    </View>
                  )}
                </View>
              ) : (
                <View style={styles.qrInner}>
                  <ActivityIndicator color="#111" />
                </View>
              )}
            </View>

            {state === 'scanned' && (
              <Text style={[styles.status, { color: statusColor }]}>已扫码，请在手机上确认</Text>
            )}
            {!qr && <Text style={styles.status}>正在生成二维码…</Text>}
            {qr && state !== 'scanned' && state !== 'success' && (
              <Text style={[styles.status, { color: statusColor }]}>{message}</Text>
            )}

            <Text style={styles.tip}>打开哔哩哔哩 App → 扫一扫 → 扫描上方二维码</Text>
            {state === 'expired' && (
              <Pressable style={styles.refreshBtn} onPress={loadQr}>
                <Ionicons name="refresh" size={16} color={colors.accent} />
                <Text style={styles.refreshText}>刷新二维码</Text>
              </Pressable>
            )}
          </View>

          <View style={[styles.footer, { paddingBottom: insets.bottom + 20 }]}>
            <Ionicons name="shield-checkmark-outline" size={14} color={colors.faint} />
            <Text style={styles.footerText}>登录凭证仅保存在本机，不会上传到第三方服务器</Text>
          </View>
        </>
      ) : (
        <View style={styles.webWrap}>
          <WebView
            source={{ uri: 'https://passport.bilibili.com/login' }}
            userAgent={UA}
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            onNavigationStateChange={handleNav}
            startInLoadingState
            renderLoading={() => (
              <View style={styles.webLoading}>
                <ActivityIndicator color={colors.accent} />
              </View>
            )}
            style={styles.web}
          />
          <View style={[styles.webBar, { paddingBottom: insets.bottom + 10 }]}>
            <Text style={styles.webTip}>支持账号密码 / 短信验证码登录，成功后自动返回</Text>
            <Pressable style={styles.doneBtn} onPress={() => finishWebLogin(false)} disabled={syncing}>
              {syncing ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.doneText}>我已登录</Text>
              )}
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  title: { color: colors.text, fontSize: 18, fontWeight: '700' },
  close: { padding: 4 },
  tabs: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: colors.card,
  },
  tabActive: { backgroundColor: colors.accent },
  tabText: { color: colors.sub, fontSize: 13 },
  tabTextActive: { color: colors.text, fontWeight: '600' },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  qrCard: {
    backgroundColor: '#fff',
    borderRadius: radius.lg,
    padding: 18,
  },
  qrInner: {
    width: 200,
    height: 200,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mask: {
    position: 'absolute',
    width: 200,
    height: 200,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  maskText: { color: '#fff', fontSize: 13 },
  status: {
    color: colors.sub,
    fontSize: 13,
    marginTop: 18,
    textAlign: 'center',
  },
  tip: { color: colors.faint, fontSize: 11, marginTop: 8, textAlign: 'center' },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: colors.card,
  },
  refreshText: { color: colors.accent, fontSize: 13 },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 24,
  },
  footerText: { color: colors.faint, fontSize: 11 },
  webWrap: { flex: 1 },
  web: { flex: 1, backgroundColor: colors.bg },
  webLoading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  webBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: colors.bg,
  },
  webTip: { color: colors.faint, fontSize: 11, flex: 1 },
  doneBtn: {
    minWidth: 88,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  doneText: { color: '#fff', fontSize: 13, fontWeight: '600' },
});