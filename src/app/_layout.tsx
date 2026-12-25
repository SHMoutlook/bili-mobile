import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colors } from '../theme';
import { AuthProvider } from '../store/auth';
import { hydrateDownloads } from '../utils/downloads';
import { hydrateProgress } from '../utils/progress';

export default function RootLayout() {
  // 启动时恢复缓存清单，视频页的「已缓存」状态和缓存列表都依赖它
  useEffect(() => {
    hydrateDownloads();
    hydrateProgress();
  }, []);

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.bg },
            headerTintColor: colors.text,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="video/[bvid]" options={{ headerShown: false }} />
          <Stack.Screen name="space/[mid]" options={{ headerShown: false }} />
          <Stack.Screen name="space/collection" options={{ headerShown: false }} />
          <Stack.Screen name="space/dynamic/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="user/relation" options={{ headerShown: false }} />
          <Stack.Screen name="message/index" options={{ headerShown: false }} />
          <Stack.Screen
            name="login"
            options={{
              presentation: 'modal',
              headerShown: false,
            }}
          />
        </Stack>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
