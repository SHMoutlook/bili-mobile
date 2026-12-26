import { requireNativeModule } from 'expo-modules-core';

interface BiliCookieModule {
  getCookie(url: string): Promise<string>;
  flush(): Promise<boolean>;
}

const native = requireNativeModule<BiliCookieModule>('BiliCookie');

/** 读取 WebView 在指定域名下保存的 cookie 串 */
export function getWebCookie(url: string): Promise<string> {
  return native.getCookie(url);
}

/** 把 cookie 落盘 */
export function flushWebCookie(): Promise<boolean> {
  return native.flush();
}

/** 把 "a=1; b=2" 解析成对象 */
export function parseCookieHeader(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (name) out[name] = value;
  }
  return out;
}