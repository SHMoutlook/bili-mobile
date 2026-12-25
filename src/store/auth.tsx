import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ensureCookies, isLoggedIn, clearCookies } from '../api/client';
import { getNav, NavUser } from '../api/bilibili';

/** 登录用户信息本地备份：断网时也能显示已登录，不弹登录页 */
const USER_KEY = 'bilimobile.user';

interface AuthContextValue {
  user: NavUser | null;
  ready: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  ready: false,
  refresh: async () => {},
  logout: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<NavUser | null>(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    await ensureCookies();
    if (!isLoggedIn()) {
      setUser(null);
      AsyncStorage.removeItem(USER_KEY).catch(() => {});
      return;
    }
    try {
      const u = await getNav();
      if (u.isLogin) {
        setUser(u);
        AsyncStorage.setItem(USER_KEY, JSON.stringify(u)).catch(() => {});
      } else {
        setUser(null);
        AsyncStorage.removeItem(USER_KEY).catch(() => {});
      }
    } catch {
      // 网络不可用：保留本地缓存的登录态，不清空、不跳登录
    }
  }, []);

  const logout = useCallback(async () => {
    await clearCookies();
    AsyncStorage.removeItem(USER_KEY).catch(() => {});
    setUser(null);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      // 先用本地备份把界面点亮，再静默校验一次
      let cachedUser: NavUser | null = null;
      try {
        const raw = await AsyncStorage.getItem(USER_KEY);
        if (raw) cachedUser = JSON.parse(raw) as NavUser;
      } catch {
        cachedUser = null;
      }
      if (!alive) return;
      if (cachedUser) {
        setUser(cachedUser);
        setReady(true);
        await refresh();
      } else {
        await refresh();
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [refresh]);

  return (
    <AuthContext.Provider value={{ user, ready, refresh, logout }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
