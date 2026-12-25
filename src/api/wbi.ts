import md5Lib from 'js-md5';
import { http } from './client';

const md5 = md5Lib as unknown as (message: string) => string;

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28,
  14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21,
  56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

interface WbiKeys {
  imgKey: string;
  subKey: string;
  ts: number;
}

let cache: WbiKeys | null = null;

function keyFromUrl(url: string): string {
  return (url.split('/').pop() || '').replace(/\.\w+$/, '');
}

async function fetchKeys(): Promise<WbiKeys> {
  const res = await http('https://api.bilibili.com/x/web-interface/nav');
  const imgUrl: string = res.json?.data?.wbi_img?.img_url || '';
  const subUrl: string = res.json?.data?.wbi_img?.sub_url || '';
  if (!imgUrl || !subUrl) throw new Error('获取 WBI 签名密钥失败');
  return { imgKey: keyFromUrl(imgUrl), subKey: keyFromUrl(subUrl), ts: Date.now() };
}

async function getKeys(force = false): Promise<WbiKeys> {
  if (!force && cache && Date.now() - cache.ts < 60 * 60 * 1000) return cache;
  cache = await fetchKeys();
  return cache;
}

function mixinKey(keys: WbiKeys): string {
  const raw = keys.imgKey + keys.subKey;
  let out = '';
  for (const i of MIXIN_KEY_ENC_TAB) out += raw[i] || '';
  return out.slice(0, 32);
}

/** 对参数做 WBI 签名，返回可直接拼接到 URL 的 query string */
export async function signWbi(params: Record<string, any>): Promise<string> {
  let keys = await getKeys();
  const wts = Math.floor(Date.now() / 1000);
  const signedParams: Record<string, string> = { ...params, wts: String(wts) };
  const query = Object.keys(signedParams)
    .sort()
    .map((k) => {
      const value = String(signedParams[k]).replace(/[!'()*]/g, '');
      return `${encodeURIComponent(k)}=${encodeURIComponent(value)}`;
    })
    .join('&');

  const wRid = md5(query + mixinKey(keys));
  return `${query}&w_rid=${wRid}`;
}

export function resetWbiCache() {
  cache = null;
}
