import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEV_SESSION } from './devSession';

const COOKIE_KEY = 'bilimobile.cookies';

export const UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36';

const REFERER = 'https://www.bilibili.com/';

let cookieJar: Record<string, string> = {};
let cookiesPromise: Promise<void> | null = null;

/**
 * 加载 Cookie（只执行一次）。
 * 返回共享 Promise 而不是布尔标志：多个调用方并发时都必须等加载真正完成，
 * 否则启动阶段的早请求会让后续登录状态检查读到空的 cookie jar。
 */
export function ensureCookies(): Promise<void> {
  if (!cookiesPromise) {
    cookiesPromise = (async () => {
      try {
        const raw = await AsyncStorage.getItem(COOKIE_KEY);
        if (raw) cookieJar = JSON.parse(raw) || {};
      } catch {
        cookieJar = {};
      }
      // 测试期：内置登录态只做「种子」——本地缓存缺哪个字段才补哪个，
      // 不整体覆盖，否则服务器轮换后的新 bili_jct 每次启动都被旧值顶掉，POST 必报 CSRF 失败
      for (const [k, v] of Object.entries(DEV_SESSION)) {
        if (!cookieJar[k]) cookieJar[k] = v;
      }
      persist();
    })();
  }
  return cookiesPromise;
}

function persist() {
  AsyncStorage.setItem(COOKIE_KEY, JSON.stringify(cookieJar)).catch(() => {});
}

export function getCookie(name: string): string {
  return cookieJar[name] || '';
}

export function cookieHeader(): string {
  return Object.entries(cookieJar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export function csrfToken(): string {
  return getCookie('bili_jct');
}

export function userId(): number {
  return Number(getCookie('DedeUserID')) || 0;
}

export function isLoggedIn(): boolean {
  return !!getCookie('SESSDATA');
}

export async function clearCookies() {
  cookieJar = {};
  try {
    await AsyncStorage.removeItem(COOKIE_KEY);
  } catch {
    // ignore
  }
}

/** 从 Set-Cookie 响应头（可能是多行/多 cookie 合并）解析并写入 cookie jar */
export function applySetCookie(raw: string | null | undefined) {
  if (!raw) return;
  let changed = false;
  const lines = raw.split(/[\r\n]+/);
  for (const line of lines) {
    if (!line.trim()) continue;
    const chunks = line.split(/,(?=\s*[A-Za-z0-9_.-]+=)/);
    for (const chunk of chunks) {
      const first = chunk.trim().split(';')[0];
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (!/^[A-Za-z0-9_.-]+$/.test(name)) continue;
      if (!value || /max-age=0/i.test(chunk)) {
        if (cookieJar[name] !== undefined) {
          delete cookieJar[name];
          changed = true;
        }
      } else if (cookieJar[name] !== value) {
        cookieJar[name] = value;
        changed = true;
      }
    }
  }
  if (changed) persist();
}

/** 从跨域登录返回的 url 查询参数中提取 cookie（扫码登录备用方案） */
export function applyCookiesFromUrl(url: string | undefined) {
  if (!url) return;
  let changed = false;
  try {
    const query = url.split('?')[1] || '';
    for (const pair of query.split('&')) {
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const name = decodeURIComponent(pair.slice(0, idx));
      const value = decodeURIComponent(pair.slice(idx + 1));
      if (!value) continue;
      if (['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid'].includes(name)) {
        cookieJar[name] = value;
        changed = true;
      }
    }
  } catch {
    // ignore
  }
  if (changed) persist();
}

/** 写入一组登录 cookie（来自 WebView 官方登录页读取到的 CookieManager） */
export function setAuthCookies(map: Record<string, string>) {
  let changed = false;
  for (const name of Object.keys(map)) {
    const value = map[name];
    if (!value) continue;
    if (cookieJar[name] !== value) {
      cookieJar[name] = value;
      changed = true;
    }
  }
  if (changed) persist();
}

function buildQuery(params?: Record<string, any>): string {
  if (!params) return '';
  return Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
    .join('&');
}

export interface HttpResult {
  status: number;
  json: any;
  text: string;
  setCookieRaw: string;
}

export interface HttpOptions {
  method?: 'GET' | 'POST';
  params?: Record<string, any>;
  body?: Record<string, any>;
  headers?: Record<string, string>;
  withCookie?: boolean;
}

function parseAllHeaders(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/[\r\n]+/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (!out[key]) out[key] = value;
  }
  return out;
}

export async function http(url: string, options: HttpOptions = {}): Promise<HttpResult> {
  await ensureCookies();
  const method = options.method || 'GET';
  let fullUrl = url;
  if (options.params) {
    const q = buildQuery(options.params);
    if (q) fullUrl += (fullUrl.includes('?') ? '&' : '?') + q;
  }

  const headers: Record<string, string> = {
    'User-Agent': UA,
    Referer: REFERER,
    Origin: 'https://www.bilibili.com',
    Accept: 'application/json, text/plain, */*',
    ...options.headers,
  };
  const cookie = cookieHeader();
  if (options.withCookie !== false && cookie) headers.Cookie = cookie;

  let body: string | undefined;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = Object.keys(options.body || {})
      .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String((options.body as any)[k]))}`)
      .join('&');
  }

  return new Promise<HttpResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, fullUrl);
    xhr.timeout = 20000;
    Object.entries(headers).forEach(([k, v]) => {
      try {
        xhr.setRequestHeader(k, v);
      } catch {
        // ignore illegal header
      }
    });
    xhr.onload = () => {
      const rawHeaders = xhr.getAllResponseHeaders() || '';
      const headersMap = parseAllHeaders(rawHeaders);
      const setCookieRaw = headersMap['set-cookie'] || '';
      const text = xhr.responseText || '';
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      resolve({ status: xhr.status, json, text, setCookieRaw });
    };
    xhr.onerror = () => reject(new Error('网络请求失败，请检查网络连接'));
    xhr.ontimeout = () => reject(new Error('请求超时，请重试'));
    xhr.send(body);
  });
}
