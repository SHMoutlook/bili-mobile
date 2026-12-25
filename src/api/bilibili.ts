import { http, applySetCookie, applyCookiesFromUrl, isLoggedIn, csrfToken, userId } from './client';
import { inflate as pakoInflate, inflateRaw as pakoInflateRaw, ungzip as pakoUngzip } from 'pako';
import { signWbi, resetWbiCache } from './wbi';
import { stripHtml, normalizeImage } from '../utils/format';

const API = 'https://api.bilibili.com';
const PASSPORT = 'https://passport.bilibili.com';

export class ApiError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
    this.name = 'ApiError';
  }
}

function encodeParams(params: Record<string, any>): string {
  return Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
    .join('&');
}

async function unwrap<T>(res: { json: any }): Promise<T> {
  if (!res.json) throw new ApiError(-1, '接口返回数据异常');
  const { code, message, data } = res.json;
  if (code === 0) return data as T;
  throw new ApiError(code, message || '请求失败');
}

export async function apiGet<T>(
  path: string,
  params: Record<string, any> = {},
  opts: { signed?: boolean } = {},
): Promise<T> {
  let retried = false;
  for (;;) {
    const qs = opts.signed ? await signWbi(params) : encodeParams(params);
    const res = await http(`${API}${path}${qs ? '?' + qs : ''}`);
    if (res.json && res.json.code === -403 && opts.signed && !retried) {
      retried = true;
      resetWbiCache();
      continue;
    }
    return unwrap<T>(res);
  }
}

export async function apiPost<T>(path: string, body: Record<string, any>): Promise<T> {
  const res = await http(`${API}${path}`, { method: 'POST', body });
  return unwrap<T>(res);
}

/* ---------------- 类型 ---------------- */

export interface Owner {
  mid: number;
  name: string;
  face: string;
}

export interface VideoStat {
  view: number;
  danmaku: number;
  reply: number;
  favorite: number;
  coin: number;
  share: number;
  like: number;
}

export interface VideoItem {
  aid: number;
  bvid: string;
  title: string;
  pic: string;
  owner: Owner;
  stat: VideoStat;
  duration: number;
  pubdate: number;
  desc: string;
  cid?: number;
  pageCount?: number;
}

export interface VideoPage {
  cid: number;
  page: number;
  part: string;
  duration: number;
}

export interface VideoDetail extends VideoItem {
  desc: string;
  tname: string;
  pages: VideoPage[];
  videos: number;
  ctime: number;
}

export interface TagItem {
  tag_id: number;
  tag_name: string;
}

export interface ReplyMember {
  mid: number;
  uname: string;
  avatar: string;
  level: number;
  vip: boolean;
  sign?: string;
}

export interface Reply {
  rpid: number;
  mid: number;
  like: number;
  ctime: number;
  member: ReplyMember;
  content: { message: string };
  rcount: number;
  replies?: Reply[];
}

export interface CommentResult {
  replies: Reply[];
  total: number;
  nextOffset: string;
  hasMore: boolean;
}

export interface NavUser {
  isLogin: boolean;
  mid: number;
  uname: string;
  face: string;
  sign: string;
  level: number;
  vipStatus: number;
  vipType: number;
  vipLabel: string;
  following: number;
  follower: number;
  coins: number;
}

/* ---------------- 归一化 ---------------- */

function parseDurationStr(d: unknown): number {
  if (typeof d === 'number') return d;
  if (typeof d !== 'string' || !d) return 0;
  const parts = d.split(':').map((x) => Number(x));
  if (parts.some((x) => !isFinite(x))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function normalizeVideo(raw: any): VideoItem {
  const stat = raw?.stat || {};
  return {
    aid: Number(raw?.aid ?? raw?.id ?? 0),
    bvid: raw?.bvid ?? '',
    title: stripHtml(raw?.title ?? ''),
    pic: normalizeImage(raw?.pic ?? raw?.cover ?? ''),
    owner: {
      mid: Number(raw?.owner?.mid ?? raw?.mid ?? 0),
      name: raw?.owner?.name ?? raw?.author ?? '',
      face: normalizeImage(raw?.owner?.face ?? raw?.upic ?? '', 'avatar'),
    },
    stat: {
      view: Number(stat.view ?? raw?.play ?? 0),
      danmaku: Number(stat.danmaku ?? raw?.video_review ?? 0),
      reply: Number(stat.reply ?? raw?.review ?? 0),
      favorite: Number(stat.favorite ?? raw?.favorites ?? 0),
      coin: Number(stat.coin ?? 0),
      share: Number(stat.share ?? 0),
      like: Number(stat.like ?? raw?.like ?? 0),
    },
    duration: parseDurationStr(raw?.duration),
    pubdate: Number(raw?.pubdate ?? raw?.senddate ?? 0),
    desc: stripHtml(raw?.desc ?? raw?.description ?? ''),
    cid: raw?.cid,
    pageCount: Number(raw?.videos ?? raw?.page_count ?? 0) || undefined,
  };
}

/** 列表统一入口：规范化并按 bvid 去重（接口同一页/翻页可能返回重复视频） */
function normalizeVideoList(rawList: any[]): VideoItem[] {
  const seen = new Set<string>();
  const out: VideoItem[] = [];
  for (const raw of rawList) {
    const item = normalizeVideo(raw);
    if (!item.bvid || seen.has(item.bvid)) continue;
    seen.add(item.bvid);
    out.push(item);
  }
  return out;
}

/* ---------------- 首页 ---------------- */

export async function getPopular(page = 1): Promise<VideoItem[]> {
  const data = await apiGet<any>('/x/web-interface/popular', { pn: page, ps: 20 });
  return normalizeVideoList(data?.list || []);
}

export async function getRanking(): Promise<VideoItem[]> {
  const data = await apiGet<any>('/x/web-interface/ranking/v2', { rid: 0, type: 'all' });
  return normalizeVideoList(data?.list || []);
}

/* ---------------- 搜索 ---------------- */

export type SearchOrder = 'totalrank' | 'click' | 'pubdate' | 'dm' | 'stow';
export type SearchDuration = '0' | '1' | '2' | '3' | '4';

export interface SearchResult {
  items: VideoItem[];
  total: number;
}

export async function searchVideos(
  keyword: string,
  page = 1,
  order: SearchOrder = 'totalrank',
  duration: SearchDuration = '0',
): Promise<SearchResult> {
  const data = await apiGet<any>(
    '/x/web-interface/wbi/search/type',
    {
      search_type: 'video',
      keyword,
      page,
      page_size: 20,
      order,
      duration,
      tids: 0,
      platform: 'pc',
    },
    { signed: true },
  );
  const list = Array.isArray(data?.result) ? data.result : [];
  return {
    items: normalizeVideoList(list.filter((x: any) => x?.bvid)),
    total: Number(data?.numResults ?? 0),
  };
}

/* ---------------- 视频详情 ---------------- */

export interface DetailResult {
  view: VideoDetail;
  tags: TagItem[];
  related: VideoItem[];
}

export async function getVideoDetail(bvid: string): Promise<DetailResult> {
  const data = await apiGet<any>('/x/web-interface/view/detail', { bvid });
  const v = data?.View;
  if (!v) throw new ApiError(-404, '视频不存在或已被删除');
  const view: VideoDetail = {
    ...normalizeVideo(v),
    desc: (v.desc ?? '').trim() || '-',
    tname: v.tname ?? '',
    pages: (v.pages || []).map((p: any) => ({
      cid: p.cid,
      page: p.page,
      part: p.part,
      duration: p.duration,
    })),
    videos: v.videos ?? 1,
    ctime: v.ctime ?? 0,
  };
  const tags: TagItem[] = (data?.Tags || []).map((t: any) => ({
    tag_id: t.tag_id,
    tag_name: t.tag_name,
  }));
  const related: VideoItem[] = (data?.Related || []).map(normalizeVideo);
  return { view, tags, related };
}

export function getPlayerUrl(bvid: string, aid: number, cid: number, page = 1): string {
  const q =
    `bvid=${encodeURIComponent(bvid)}&aid=${aid}&cid=${cid}&page=${page}` +
    '&high_quality=1&danmaku=1&autoplay=0';
  return `https://player.bilibili.com/player.html?${q}`;
}

/* ---------------- 原生播放地址 ---------------- */

export interface PlayInfo {
  url: string;
  duration: number;
}

/** 可选清晰度档位 */
export interface QualityOption {
  qn: number;
  /** 中文档位名，例如「高清 1080P」 */
  label: string;
  /** true = 该档位只能走 DASH（音视频分离），需要自建 MPD 才能播 */
  dash: boolean;
}

/** DASH 单条流的定位信息（isoff-on-demand：整文件 + SegmentBase 索引） */
export interface DashTrack {
  url: string;
  backupUrl: string;
  bandwidth: number;
  codecs: string;
  mimeType: string;
  width: number;
  height: number;
  frameRate: string;
  /** 初始化段字节范围，例如 "0-1081" */
  initRange: string;
  /** sidx 索引段字节范围 */
  indexRange: string;
  /** 编码器类型：7=AVC(H.264) 12=HEVC 13=AV1 */
  codecid: number;
}

/**
 * 哪些档位只能走 DASH：480P(32)、1080P(80) 及以上。
 * 720P(64)/360P(16) 仍走 MP4 直链，作为失败兜底（B 站 MP4 实际封顶 720P）。
 */
export function isDashQuality(qn: number): boolean {
  return qn === 32 || qn >= 74;
}

export interface DashPlayInfo {
  duration: number;
  minBufferTime: number;
  qualities: QualityOption[];
  /** 所有视频档位（按 qn 对应 DashTrack.id 反查） */
  videos: (DashTrack & { id: number })[];
  audios: DashTrack[];
}

/** MP4 单文件直链（qn<=64 时可用；B 站 MP4 实际最高 720P） */
export async function getPlayUrl(bvid: string, cid: number, qn = 64): Promise<PlayInfo> {
  const data = await apiGet<any>('/x/player/playurl', {
    bvid,
    cid,
    qn,
    fnval: 1,
    fnver: 0,
    fourk: 0,
    platform: 'html5',
    high_quality: 1,
  });
  const durl = data?.durl;
  const url = Array.isArray(durl) && durl[0]?.url ? String(durl[0].url) : '';
  if (!url) throw new ApiError(-1, '未获取到播放地址');
  return { url: url.replace(/^http:\/\//, 'https://'), duration: Number(data?.timelength ?? 0) / 1000 };
}

function normalizeTrack(r: any): DashTrack {
  const seg = r?.segment_base || r?.SegmentBase || {};
  return {
    url: String(r?.baseUrl || r?.base_url || '').replace(/^http:\/\//, 'https://'),
    backupUrl: String((r?.backupUrl || r?.backup_url || [])[0] || '').replace(/^http:\/\//, 'https://'),
    bandwidth: Number(r?.bandwidth ?? 0),
    codecs: String(r?.codecs ?? ''),
    mimeType: String(r?.mimeType || r?.mime_type || ''),
    width: Number(r?.width ?? 0),
    height: Number(r?.height ?? 0),
    frameRate: String(r?.frameRate || r?.frame_rate || ''),
    initRange: String(seg.initialization ?? ''),
    indexRange: String(seg.index_range ?? ''),
    codecid: Number(r?.codecid ?? 0),
  };
}

/**
 * 拉取 DASH 播放信息（fnval=4048）。
 * 返回所有清晰度档位 + 音视频分离流，供上层自建 MPD 播放 1080P 及以上。
 * B 站限制：未登录最高 720P（MP4）；登录后 1080P 仅 DASH 提供；大会员才有 1080P+。
 */
export async function getDashPlayInfo(bvid: string, cid: number): Promise<DashPlayInfo> {
  const data = await apiGet<any>('/x/player/playurl', {
    bvid,
    cid,
    qn: 112,
    fnval: 4048,
    fnver: 0,
    fourk: 1,
  });
  const dash = data?.dash;
  if (!dash) throw new ApiError(-1, '未获取到 DASH 播放信息');

  const acceptQ: number[] = Array.isArray(data.accept_quality) ? data.accept_quality : [];
  const acceptD: string[] = Array.isArray(data.accept_description) ? data.accept_description : [];
  const videos: (DashTrack & { id: number })[] = (dash.video || []).map((r: any) => ({
    ...normalizeTrack(r),
    id: Number(r.id),
  }));
  const audios: DashTrack[] = (dash.audio || []).map(normalizeTrack);

  // 档位列表：只保留 DASH 里真实存在的视频档位，避免给出拿不到的清晰度
  const existIds = new Set(videos.map((v) => v.id));
  const qualities: QualityOption[] = [];
  acceptQ.forEach((qn, i) => {
    if (!existIds.has(qn)) return;
    qualities.push({
      qn,
      label: acceptD[i] || `${qn}`,
      dash: isDashQuality(qn),
    });
  });

  return {
    duration: Math.round(Number(dash.duration ?? 0)) || Math.round(Number(data.timelength ?? 0) / 1000),
    minBufferTime: Number(dash.minBufferTime ?? 1.5),
    qualities,
    videos,
    audios,
  };
}

/* ---------------- 弹幕 ---------------- */

export interface DanmakuItem {
  time: number;
  mode: number; // 1-3 滚动 4 底部 5 顶部
  color: number;
  text: string;
}

/** 以 arraybuffer 拉取（供压缩响应兜底解压用） */
function xhrArrayBuffer(url: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url);
    xhr.timeout = 20000;
    try {
      xhr.setRequestHeader('User-Agent', DM_UA);
      xhr.setRequestHeader('Referer', 'https://www.bilibili.com/');
    } catch {}
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => resolve(new Uint8Array(xhr.response as ArrayBuffer));
    xhr.onerror = () => reject(new Error('网络请求失败'));
    xhr.ontimeout = () => reject(new Error('请求超时'));
    xhr.send();
  });
}

/** UTF-8 解码（优先 TextDecoder，缺失时手写降级） */
function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 0x80) {
      s += String.fromCharCode(b);
    } else if (b < 0xe0) {
      s += String.fromCharCode(((b & 0x1f) << 6) | (bytes[++i] & 0x3f));
    } else if (b < 0xf0) {
      s += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f));
    } else {
      const cp =
        ((b & 0x07) << 18) |
        ((bytes[++i] & 0x3f) << 12) |
        ((bytes[++i] & 0x3f) << 6) |
        (bytes[++i] & 0x3f);
      s += String.fromCodePoint(cp);
    }
  }
  return s;
}

/** 依次尝试 gzip / zlib / raw deflate / 明文，解出 XML 文本 */
function decompressToText(bytes: Uint8Array): string {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b)
    return pakoUngzip(bytes, { to: 'string' } as any) as unknown as string;
  if (bytes[0] === 0x3c) return decodeUtf8(bytes); // '<?xml' 明文
  try {
    const s = pakoInflate(bytes, { to: 'string' } as any) as unknown as string;
    if (s.includes('<d ')) return s;
  } catch {}
  try {
    const s = pakoInflateRaw(bytes, { to: 'string' } as any) as unknown as string;
    if (s.includes('<d ')) return s;
  } catch {}
  const s = decodeUtf8(bytes);
  if (s.includes('<d ')) return s;
  throw new Error('unknown encoding');
}

/** 弹幕请求专用 UA：伪装成 B 站官方安卓客户端，避免 CDN 按"浏览器"身份强发 br 压缩 */
const DM_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) BiliDroid/7.80.0 (bbcallen@gmail.com)';

/** 解析弹幕 XML 文本 */
function parseDanmakuXml(text: string): DanmakuItem[] {
  const out: DanmakuItem[] = [];
  const re = /<d\s+p="([^"]+)"[^>]*>([\s\S]*?)<\/d>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const p = m[1].split(',');
    const t = Number(p[0]);
    const mode = Number(p[1]);
    if (!isFinite(t)) continue;
    const raw = m[2]
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .trim();
    if (!raw) continue;
    out.push({ time: t, mode: isFinite(mode) ? mode : 1, color: Number(p[3]) || 16777215, text: raw });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

/** protobuf varint 读取：必须完整消费 64 位变长字节（弹幕 id 是 64 位），值只保留低 32 位 */
function readVarint(b: Uint8Array, pos: { i: number }): number {
  let r = 0;
  let s = 0;
  for (let n = 0; n < 10; n++) {
    const x = b[pos.i++];
    if (s < 32) r |= (x & 0x7f) << s;
    if (!(x & 0x80)) break;
    s += 7;
  }
  return r >>> 0;
}

/** 手写解析 DmSegMobileReply（BiliClient 同款 protobuf 弹幕源，只需要 progress/mode/color/content） */
function parseDmSeg(buf: Uint8Array): DanmakuItem[] {
  const out: DanmakuItem[] = [];
  const pos = { i: 0 };
  while (pos.i < buf.length) {
    const key = readVarint(buf, pos);
    const field = key >>> 3;
    const wire = key & 7;
    if (field === 1 && wire === 2) {
      const segLen = readVarint(buf, pos);
      const end = pos.i + segLen;
      let time = 0;
      let mode = 1;
      let color = 16777215;
      let text = '';
      while (pos.i < end) {
        const k2 = readVarint(buf, pos);
        const f2 = k2 >>> 3;
        const w2 = k2 & 7;
        if (w2 === 0) {
          const v = readVarint(buf, pos);
          if (f2 === 2) time = v / 1000;
          else if (f2 === 3) mode = v;
          else if (f2 === 5) color = v;
        } else if (w2 === 2) {
          const l = readVarint(buf, pos);
          if (f2 === 7) text = decodeUtf8(buf.subarray(pos.i, pos.i + l));
          pos.i += l;
        } else if (w2 === 5) pos.i += 4;
        else if (w2 === 1) pos.i += 8;
        else break;
      }
      pos.i = end;
      const trimmed = text.trim();
      if (trimmed) out.push({ time, mode, color, text: trimmed });
    } else if (wire === 0) readVarint(buf, pos);
    else if (wire === 2) pos.i += readVarint(buf, pos);
    else if (wire === 5) pos.i += 4;
    else if (wire === 1) pos.i += 8;
    else break;
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

/** 拉取弹幕：XML 端点优先（官方客户端 UA），乱码则解压，再不行切 protobuf 分段接口（按视频时长拉全部段） */
export async function getDanmaku(cid: number, durationSec = 360): Promise<DanmakuItem[]> {
  const xmlUrl = `https://comment.bilibili.com/${cid}.xml`;
  try {
    const res = await http(xmlUrl, {
      withCookie: false,
      headers: { Referer: 'https://www.bilibili.com/', 'Accept-Encoding': 'identity', 'User-Agent': DM_UA },
    });
    let text = res.text || '';
    if (!text.includes('<d ')) {
      // 响应仍是压缩二进制：手动解压一轮
      const bytes = await xhrArrayBuffer(xmlUrl);
      try {
        text = decompressToText(bytes);
      } catch {
        text = '';
      }
    }
    if (text.includes('<d ')) return parseDanmakuXml(text);
  } catch {}
  // 兜底：protobuf 分段接口（api.bilibili.com，BiliClient 同源），每段 6 分钟，按视频时长拉全
  try {
    const segCount = Math.max(1, Math.ceil(durationSec / 360));
    const parts = await Promise.all(
      Array.from({ length: segCount }, (_, i) =>
        xhrArrayBuffer(
          `https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid=${cid}&segment_index=${i + 1}`,
        )
          .then(parseDmSeg)
          .catch(() => [] as DanmakuItem[]),
      ),
    );
    return parts.flat();
  } catch {
    return [];
  }
}

/* ---------------- 评论 ---------------- */

export async function getComments(
  aid: number | string,
  offset = '',
  mode: 2 | 3 = 3,
  type = 1,
): Promise<CommentResult> {
  const data = await apiGet<any>(
    '/x/v2/reply/wbi/main',
    {
      oid: aid,
      type,
      mode,
      plat: 1,
      web_location: 1315875,
      pagination_str: JSON.stringify({ offset }),
    },
    { signed: true },
  );
  const list = Array.isArray(data?.replies) ? data.replies : [];
  const total = Number(data?.cursor?.all_count ?? 0);
  const nextOffset = String(data?.cursor?.pagination_reply?.next_offset ?? '');
  const isEnd = !!data?.cursor?.is_end;
  const replies: Reply[] = list.map((r: any) => ({
    rpid: r.rpid,
    mid: r.mid,
    like: r.like ?? 0,
    ctime: r.ctime ?? 0,
    rcount: r.rcount ?? 0,
    content: { message: r.content?.message ?? '' },
    member: {
      mid: r.member?.mid ?? 0,
      uname: r.member?.uname ?? '',
      avatar: normalizeImage(r.member?.avatar ?? '', 'avatar'),
      level: r.member?.level_info?.current_level ?? 0,
      vip: !!r.member?.vip?.vipType,
      sign: r.member?.sign ?? '',
    },
    replies: Array.isArray(r.replies)
      ? r.replies.map((s: any) => ({
          rpid: s.rpid,
          mid: s.mid,
          like: s.like ?? 0,
          ctime: s.ctime ?? 0,
          rcount: s.rcount ?? 0,
          content: { message: s.content?.message ?? '' },
          member: {
            mid: s.member?.mid ?? 0,
            uname: s.member?.uname ?? '',
            avatar: normalizeImage(s.member?.avatar ?? '', 'avatar'),
            level: s.member?.level_info?.current_level ?? 0,
            vip: !!s.member?.vip?.vipType,
            sign: s.member?.sign ?? '',
          },
        }))
      : [],
  }));
  return { replies, total, nextOffset, hasMore: !isEnd && !!nextOffset && replies.length > 0 };
}

/* ---------------- 登录 ---------------- */

export interface QrLoginInfo {
  url: string;
  key: string;
}

export async function createQrLogin(): Promise<QrLoginInfo> {
  const res = await http(`${PASSPORT}/x/passport-login/web/qrcode/generate`, {
    params: { source: 'main-fe-header' },
    withCookie: false,
  });
  const data = await unwrap<any>(res);
  if (!data?.url || !data?.qrcode_key) throw new ApiError(-1, '获取登录二维码失败');
  return { url: data.url, key: data.qrcode_key };
}

export type QrState = 'waiting' | 'scanned' | 'expired' | 'success';

export interface QrPollResult {
  state: QrState;
  message: string;
}

export async function pollQrLogin(key: string): Promise<QrPollResult> {
  const res = await http(`${PASSPORT}/x/passport-login/web/qrcode/poll`, {
    params: { qrcode_key: key, source: 'main-fe-header' },
  });
  if (!res.json) throw new ApiError(-1, '登录状态查询失败');
  const d = res.json.data || {};
  const code = Number(d.code);
  if (code === 0) {
    applySetCookie(res.setCookieRaw);
    applyCookiesFromUrl(d.url);
    return { state: 'success', message: '登录成功' };
  }
  if (code === 86101) return { state: 'waiting', message: '请使用哔哩哔哩手机客户端扫码' };
  if (code === 86090) return { state: 'scanned', message: '已扫码，请在手机上确认登录' };
  if (code === 86038) return { state: 'expired', message: '二维码已失效，请刷新' };
  return { state: 'waiting', message: d.message || '等待扫码' };
}

export async function getNav(): Promise<NavUser> {
  const data = await apiGet<any>('/x/web-interface/nav');
  const vip = data?.vip || {};
  const mid = Number(data?.mid ?? 0);

  // nav 接口不返回 简介/关注数/粉丝数：分别用 relation/stat 和 acc/info 补齐。
  // 两个补数请求并行，任何一个失败都回退到 nav 的默认空值，不影响主资料展示。
  let following = Number(data?.following ?? 0);
  let follower = Number(data?.follower ?? 0);
  let sign = data?.sign ?? '';
  if (data?.isLogin && mid > 0) {
    const [stat, acc] = await Promise.allSettled([
      apiGet<any>('/x/relation/stat', { vmid: mid }),
      apiGet<any>('/x/space/wbi/acc/info', { mid }, { signed: true }),
    ]);
    if (stat.status === 'fulfilled') {
      following = Number(stat.value?.following ?? following);
      follower = Number(stat.value?.follower ?? follower);
    }
    if (acc.status === 'fulfilled') {
      sign = acc.value?.sign ?? sign;
    }
  }

  return {
    isLogin: !!data?.isLogin,
    mid,
    uname: data?.uname ?? '',
    face: normalizeImage(data?.face ?? '', 'avatar'),
    sign,
    level: data?.level_info?.current_level ?? 0,
    vipStatus: vip.vipStatus ?? 0,
    vipType: vip.vipType ?? 0,
    vipLabel: vip.vipType === 2 ? '年度大会员' : vip.vipType === 1 ? '大会员' : '',
    following,
    follower,
    coins: Number(data?.money ?? 0),
  };
}

/* ---------------- 三连 ---------------- */

function requireLogin() {
  if (!isLoggedIn()) throw new ApiError(-101, '请先登录');
  const csrf = csrfToken();
  if (!csrf) throw new ApiError(-101, '登录信息不完整，请重新登录');
  return csrf;
}

export async function hasLikedVideo(aid: number): Promise<boolean> {
  if (!isLoggedIn()) return false;
  const data = await apiGet<any>('/x/web-interface/archive/has/like', { aid });
  return Number(data) === 1;
}

export async function hasFavouredVideo(aid: number): Promise<boolean> {
  if (!isLoggedIn()) return false;
  const data = await apiGet<any>('/x/v2/fav/video/favoured', { aid });
  if (typeof data === 'boolean') return data;
  return !!data?.favoured;
}

export async function likeVideo(aid: number, like: boolean): Promise<void> {
  const csrf = requireLogin();
  await apiPost('/x/web-interface/archive/like', { aid, like: like ? 1 : 2, csrf });
}

export async function coinVideo(aid: number, count = 1): Promise<void> {
  const csrf = requireLogin();
  await apiPost('/x/web-interface/coin/add', {
    aid,
    multiply: count,
    select_like: 1,
    csrf,
  });
}

export async function getFavFolders(mid: number): Promise<{ id: number; title: string }[]> {
  const data = await apiGet<any>('/x/v3/fav/folder/created/list-all', { up_mid: mid });
  const list = Array.isArray(data?.list) ? data.list : [];
  return list.map((f: any) => ({ id: f.id, title: f.title }));
}

export async function addFavorite(aid: number, folderId: number): Promise<void> {
  const csrf = requireLogin();
  await apiPost('/x/v3/fav/resource/deal', {
    rid: aid,
    type: 2,
    add_media_ids: folderId,
    csrf,
  });
}

export async function removeFavorite(aid: number, folderId: number): Promise<void> {
  const csrf = requireLogin();
  await apiPost('/x/v3/fav/resource/deal', {
    rid: aid,
    type: 2,
    del_media_ids: folderId,
    csrf,
  });
}

export async function setFollow(mid: number, follow: boolean): Promise<void> {
  const csrf = requireLogin();
  await apiPost('/x/relation/modify', { fid: mid, act: follow ? 1 : 2, re_src: 11, csrf });
}

export async function isFollowing(mid: number): Promise<boolean> {
  if (!isLoggedIn()) return false;
  try {
    const data = await apiGet<any>('/x/relation', { fid: mid });
    return !!data?.attribute;
  } catch {
    return false;
  }
}

export function currentUserId(): number {
  return userId();
}

/* ---------------- 我的：收藏夹列表 / 夹内视频 / 观看历史 / 稍后再看 ----------------
   说明：这些接口都按 mid 参数化，后续做用户空间页（点作者头像进主页、
   关注/粉丝列表）时可直接复用，不用再开一套请求层。 */

export interface FavFolderItem {
  id: number;
  title: string;
  count: number;
  cover: string;
}

/** 收藏夹列表（带视频数和封面，供「我的-收藏」页展示） */
export async function getFavFolderList(): Promise<FavFolderItem[]> {
  const data = await apiGet<any>('/x/v3/fav/folder/created/list', {
    pn: 1,
    ps: 50,
    up_mid: userId(),
  });
  const list = Array.isArray(data?.list) ? data.list : [];
  return list.map((f: any) => ({
    id: Number(f.id),
    title: String(f.title ?? ''),
    count: Number(f.media_count ?? 0),
    cover: normalizeImage(f.cover ?? '', 'cover'),
  }));
}

/** 收藏夹内视频（分页） */
export async function getFavFolderVideos(
  mediaId: number,
  pn: number,
): Promise<{ items: VideoItem[]; hasMore: boolean }> {
  const data = await apiGet<any>('/x/v3/fav/resource/list', {
    media_id: mediaId,
    pn,
    ps: 20,
    platform: 'web',
  });
  const medias = Array.isArray(data?.medias) ? data.medias : [];
  const items: VideoItem[] = medias
    .filter((m: any) => m?.bvid || m?.bv_id)
    .map((m: any) => ({
      aid: Number(m.id ?? 0),
      bvid: String(m.bvid ?? m.bv_id ?? ''),
      title: String(m.title ?? ''),
      pic: normalizeImage(m.cover ?? '', 'cover'),
      owner: {
        mid: Number(m.upper?.mid ?? 0),
        name: String(m.upper?.name ?? ''),
        face: normalizeImage(m.upper?.face ?? '', 'avatar'),
      },
      stat: {
        view: Number(m.cnt_info?.play ?? 0),
        danmaku: Number(m.cnt_info?.danmaku ?? 0),
        reply: 0,
        favorite: 0,
        coin: 0,
        share: 0,
        like: 0,
      },
      duration: Number(m.duration ?? 0),
      pubdate: Number(m.pubtime ?? 0),
      desc: '',
    }));
  return { items, hasMore: !!data?.has_more };
}

/** 观看历史（view_at 游标翻页，首页传 0） */
export async function getHistory(
  viewAt: number,
): Promise<{ items: VideoItem[]; nextCursor: number; hasMore: boolean }> {
  const data = await apiGet<any>('/x/web-interface/history/cursor', {
    ps: 20,
    type: 'archive',
    view_at: viewAt || undefined,
  });
  const list = Array.isArray(data?.list) ? data.list : [];
  const items: VideoItem[] = list
    .filter((h: any) => h?.history?.bvid)
    .map((h: any) => ({
      aid: Number(h.history.oid ?? 0),
      bvid: String(h.history.bvid),
      title: String(h.title ?? ''),
      pic: normalizeImage(h.cover ?? '', 'cover'),
      owner: {
        mid: Number(h.author_mid ?? 0),
        name: String(h.author_name ?? ''),
        face: '',
      },
      stat: {
        view: Number(h.stat?.view ?? 0),
        danmaku: Number(h.stat?.danmaku ?? 0),
        reply: 0,
        favorite: 0,
        coin: 0,
        share: 0,
        like: 0,
      },
      duration: Number(h.duration ?? 0),
      pubdate: Number(h.view_at ?? 0),
      desc: '',
    }));
  const nextCursor = Number(data?.cursor?.view_at ?? 0);
  return { items, nextCursor, hasMore: items.length >= 20 && nextCursor > 0 };
}

/** 稍后再看（一次全量返回） */
export async function getWatchLater(): Promise<VideoItem[]> {
  const data = await apiGet<any>('/x/v2/history/toview');
  const list = Array.isArray(data?.list) ? data.list : [];
  return list
    .filter((b: any) => b?.bvid)
    .map((b: any) => ({
      aid: Number(b.aid ?? 0),
      bvid: String(b.bvid),
      title: String(b.title ?? ''),
      pic: normalizeImage(b.pic ?? '', 'cover'),
      owner: {
        mid: Number(b.owner?.mid ?? 0),
        name: String(b.owner?.name ?? ''),
        face: normalizeImage(b.owner?.face ?? '', 'avatar'),
      },
      stat: {
        view: Number(b.stat?.view ?? 0),
        danmaku: Number(b.stat?.danmaku ?? 0),
        reply: Number(b.stat?.reply ?? 0),
        favorite: Number(b.stat?.favorite ?? 0),
        coin: Number(b.stat?.coin ?? 0),
        share: Number(b.stat?.share ?? 0),
        like: Number(b.stat?.like ?? 0),
      },
      duration: Number(b.duration ?? 0),
      pubdate: Number(b.pubdate ?? 0),
      desc: '',
    }));
}

/** 加入稍后再看 */
export async function addWatchLater(aid: number): Promise<void> {
  const csrf = requireLogin();
  await apiPost('/x/v2/history/toview/add', { aid, csrf });
}

/** 从稍后再看移除 */
export async function removeWatchLater(aid: number): Promise<void> {
  const csrf = requireLogin();
  await apiPost('/x/v2/history/toview/del', { aid, csrf });
}

/* ---------------- 评论的楼中楼回复 ---------------- */

export interface SubReplyResult {
  /** 被评论的原评论（置顶展示用） */
  root: Reply | null;
  replies: Reply[];
  total: number;
  hasMore: boolean;
}

/** 某条评论下的回复列表（分页） */
export async function getSubReplies(
  oid: number,
  root: number,
  pn: number,
): Promise<SubReplyResult> {
  const data = await apiGet<any>('/x/v2/reply/reply', { type: 1, oid, root, pn, ps: 20 });
  const mapOne = (r: any): Reply => ({
    rpid: r.rpid,
    mid: r.mid,
    like: r.like ?? 0,
    ctime: r.ctime ?? 0,
    rcount: 0,
    content: { message: r.content?.message ?? '' },
    member: {
      mid: r.member?.mid ?? 0,
      uname: r.member?.uname ?? '',
      avatar: normalizeImage(r.member?.avatar ?? '', 'avatar'),
      level: r.member?.level_info?.current_level ?? 0,
      vip: !!r.member?.vip?.vipType,
      sign: '',
    },
    replies: [],
  });
  const list = Array.isArray(data?.replies) ? data.replies : [];
  const replies: Reply[] = list.map(mapOne);
  const rootReply: Reply | null = data?.root ? mapOne(data.root) : null;
  const total = Number(data?.page?.count ?? 0);
  return { root: rootReply, replies, total, hasMore: pn * 20 < total };
}

/* ---------------- UP 主空间 / 合集 / 关注 / 粉丝 / 动态 ---------------- */

export interface SpaceUser {
  mid: number;
  name: string;
  face: string;
  sign: string;
  level: number;
  following: number;
  follower: number;
  likes: number;
  archiveCount: number;
  vipType: number;
}

/** UP 主主页信息（acc/info 需要 wbi 签名；关注/粉丝数走 relation/stat 补；
     acc/info 被风控时回退到 web-interface/card） */
export async function getSpaceInfo(mid: number): Promise<SpaceUser> {
  const [infoRes, statRes] = await Promise.allSettled([
    apiGet<any>('/x/space/wbi/acc/info', { mid }, { signed: true }),
    apiGet<any>('/x/relation/stat', { vmid: mid }),
  ]);
  const s = statRes.status === 'fulfilled' ? statRes.value ?? {} : {};
  if (infoRes.status === 'fulfilled') {
    const d = infoRes.value ?? {};
    return {
      mid,
      name: String(d.name ?? ''),
      face: normalizeImage(d.face ?? '', 'avatar'),
      sign: String(d.sign ?? ''),
      level: Number(d.level ?? 0),
      following: Number(s.following ?? 0),
      follower: Number(s.follower ?? 0),
      likes: Number(d.likes ?? 0),
      archiveCount: Number(d.archive_count ?? 0),
      vipType: Number(d.vip?.type ?? 0),
    };
  }
  const card = await apiGet<any>('/x/web-interface/card', { mid, photo: 'false' });
  const c = card?.card ?? {};
  return {
    mid,
    name: String(c.name ?? ''),
    face: normalizeImage(c.face ?? '', 'avatar'),
    sign: String(c.sign ?? ''),
    level: Number(c.level_info?.current_level ?? 0),
    following: Number(s.following ?? c.attention ?? 0),
    follower: Number(s.follower ?? c.fans ?? 0),
    likes: Number(c.likes ?? 0),
    archiveCount: Number(c.archive_count ?? 0),
    vipType: Number(c.vip?.vipType ?? 0),
  };
}

/** "12:34" / "1:02:03" / 秒数 → 秒 */
function parseClock(v: any): number {
  if (typeof v === 'number') return v;
  const parts = String(v ?? '')
    .split(':')
    .map((x) => Number(x) || 0);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return Number(v) || 0;
}

/** UP 主投稿视频（wbi 签名分页，按发布时间倒序） */
export async function getSpaceVideos(
  mid: number,
  pn: number,
): Promise<{ items: VideoItem[]; hasMore: boolean }> {
  const data = await apiGet<any>(
    '/x/space/wbi/arc/search',
    {
      mid,
      ps: 30,
      pn,
      order: 'pubdate',
      platform: 'web',
      web_location: 1550101,
      // 这几个 dm_* 参数是 web 端固定带的，缺了容易被风控成 -352
      dm_img_list: '[]',
      dm_img_str: 'V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ',
      dm_cover_img_str: 'QU5HTEUgKEludGVsLCBJbnRlbChSKSBVSEQgR3JhcGhpY3MpIERpcmVjdDNEMTE=',
      dm_img_inter: '{"ds":[],"wh":[0,0,0],"of":[0,0,0]}',
    },
    { signed: true },
  );
  const vlist = Array.isArray(data?.list?.vlist) ? data.list.vlist : [];
  const count = Number(data?.page?.count ?? 0);
  const items: VideoItem[] = vlist
    .filter((v: any) => v?.bvid)
    .map((v: any) => ({
      aid: Number(v.aid ?? 0),
      bvid: String(v.bvid ?? ''),
      title: String(v.title ?? ''),
      pic: normalizeImage(v.pic ?? '', 'cover'),
      owner: { mid, name: '', face: '' },
      stat: {
        view: Number(v.play ?? 0),
        danmaku: Number(v.video_review ?? 0),
        reply: 0,
        favorite: 0,
        coin: 0,
        share: 0,
        like: 0,
      },
      duration: parseClock(v.length),
      pubdate: Number(v.created ?? 0),
      desc: String(v.description ?? ''),
    }));
  return { items, hasMore: items.length > 0 && count > pn * 30 };
}

export interface SpaceCollection {
  id: number;
  kind: 'season' | 'series';
  title: string;
  cover: string;
  count: number;
}

/** 合集 / 系列列表 */
export async function getSpaceCollections(mid: number): Promise<SpaceCollection[]> {
  const data = await apiGet<any>('/x/polymer/web-space/seasons_series_list', {
    mid,
    page_num: 1,
    page_size: 20,
  });
  const lists = data?.items_lists ?? {};
  const seasons: SpaceCollection[] = (lists.seasons_list ?? []).map((s: any) => ({
    id: Number(s.meta?.season_id ?? 0),
    kind: 'season' as const,
    title: String(s.meta?.name ?? ''),
    cover: normalizeImage(s.meta?.cover ?? '', 'cover'),
    count: Number(s.meta?.total ?? 0),
  }));
  const series: SpaceCollection[] = (lists.series_list ?? []).map((s: any) => ({
    id: Number(s.meta?.series_id ?? 0),
    kind: 'series' as const,
    title: String(s.meta?.name ?? ''),
    cover: normalizeImage(s.meta?.cover ?? '', 'cover'),
    count: Number(s.meta?.total ?? 0),
  }));
  return [...seasons, ...series].filter((c) => c.id > 0);
}

/** 合集内的视频（分页） */
export async function getCollectionVideos(
  mid: number,
  kind: 'season' | 'series',
  id: number,
  pn: number,
): Promise<{ items: VideoItem[]; hasMore: boolean }> {
  const data =
    kind === 'season'
      ? await apiGet<any>('/x/polymer/web-space/seasons_archives_list', {
          mid,
          season_id: id,
          sort_reverse: 'false',
          page_num: pn,
          page_size: 20,
        })
      : await apiGet<any>(
          '/x/series/archives',
          { mid, series_id: id, only_normal: 'true', sort: 'desc', pn, ps: 20 },
          { signed: true },
        );
  const archives = Array.isArray(data?.archives) ? data.archives : [];
  const items: VideoItem[] = archives
    .filter((a: any) => a?.bvid)
    .map((a: any) => ({
      aid: Number(a.aid ?? 0),
      bvid: String(a.bvid ?? ''),
      title: String(a.title ?? ''),
      pic: normalizeImage(a.pic ?? '', 'cover'),
      owner: { mid, name: '', face: '' },
      stat: {
        view: Number(a.stat?.view ?? 0),
        danmaku: Number(a.stat?.danmaku ?? 0),
        reply: 0,
        favorite: 0,
        coin: 0,
        share: 0,
        like: 0,
      },
      duration: parseClock(a.duration),
      pubdate: Number(a.pubdate ?? 0),
      desc: '',
    }));
  return { items, hasMore: pn * 20 < Number(data?.page?.total ?? 0) };
}

/** 合集里某视频的下一集（自动连播用；最多翻 10 页找不到就算结束） */
export async function getCollectionNext(
  mid: number,
  kind: 'season' | 'series',
  id: number,
  bvid: string,
): Promise<VideoItem | null> {
  for (let pn = 1; pn <= 10; pn++) {
    const { items, hasMore } = await getCollectionVideos(mid, kind, id, pn);
    const idx = items.findIndex((v) => v.bvid === bvid);
    if (idx >= 0) {
      if (idx < items.length - 1) return items[idx + 1];
      if (!hasMore) return null;
      const next = await getCollectionVideos(mid, kind, id, pn + 1);
      return next.items[0] ?? null;
    }
    if (!hasMore) return null;
  }
  return null;
}

export interface RelationUser {
  mid: number;
  name: string;
  face: string;
  sign: string;
  following: boolean;
}

function mapRelationUsers(list: any[]): RelationUser[] {
  return list
    .filter((u: any) => u?.mid)
    .map((u: any) => ({
      mid: Number(u.mid),
      name: String(u.uname ?? ''),
      face: normalizeImage(u.face ?? '', 'avatar'),
      sign: String(u.sign ?? ''),
      following: u.attribute === 2 || u.attribute === 6,
    }));
}

/** 关注列表（需要登录） */
export async function getFollowingList(
  mid: number,
  pn: number,
): Promise<{ items: RelationUser[]; hasMore: boolean }> {
  const data = await apiGet<any>('/x/relation/followings', {
    vmid: mid,
    pn,
    ps: 20,
    order: 'desc',
    order_type: 'attention',
  });
  const list = Array.isArray(data?.list) ? data.list : [];
  return { items: mapRelationUsers(list), hasMore: pn * 20 < Number(data?.total ?? 0) };
}

/** 粉丝列表（需要登录） */
export async function getFollowerList(
  mid: number,
  pn: number,
): Promise<{ items: RelationUser[]; hasMore: boolean }> {
  const data = await apiGet<any>('/x/relation/followers', { vmid: mid, pn, ps: 20 });
  const list = Array.isArray(data?.list) ? data.list : [];
  return { items: mapRelationUsers(list), hasMore: pn * 20 < Number(data?.total ?? 0) };
}

export interface SpaceDynamic {
  id: string;
  text: string;
  pubTime: number;
  archive: { bvid: string; title: string; cover: string; duration: number; play: number } | null;
}

/** UP 主动态（只取文字与投稿视频卡片，图文等类型只留文字） */
export async function getSpaceDynamics(
  mid: number,
  offset: string,
): Promise<{ items: SpaceDynamic[]; offset: string; hasMore: boolean }> {
  const data = await apiGet<any>('/x/polymer/web-dynamic/v1/feed/space', {
    host_mid: mid,
    offset,
    timezone_offset: -480,
  });
  const list = Array.isArray(data?.items) ? data.items : [];
  const items: SpaceDynamic[] = list.map((it: any) => {
    const dyn = it?.modules?.module_dynamic ?? {};
    const author = it?.modules?.module_author ?? {};
    const major = dyn?.major ?? {};
    const archive =
      major?.archive && (major.type === 'MAJOR_TYPE_ARCHIVE' || major.type === 'MAJOR_TYPE_PGC')
        ? {
            bvid: String(major.archive.bvid ?? ''),
            title: String(major.archive.title ?? ''),
            cover: normalizeImage(major.archive.cover ?? '', 'cover'),
            duration: parseClock(major.archive.duration_text),
            play: Number(major.archive.stat?.play ?? 0),
          }
        : null;
    return {
      id: String(it?.id_str ?? ''),
      text: stripHtml(String(dyn?.desc?.text ?? '')),
      pubTime: Number(author?.pub_ts ?? 0),
      archive: archive?.bvid ? archive : null,
    };
  });
  return {
    items: items.filter((d) => d.text || d.archive),
    offset: String(data?.offset ?? ''),
    hasMore: !!data?.has_more,
  };
}

export interface DynamicDetail {
  id: string;
  text: string;
  pubTime: number;
  author: { mid: number; name: string; face: string };
  images: string[];
  archive: { bvid: string; title: string; cover: string; duration: number; play: number } | null;
  stat: { forward: number; comment: number; like: number };
  commentType: number;
  commentOid: string;
}

/** 动态详情（文字 / 图片 / 附带视频 + 评论计数） */
export async function getDynamicDetail(id: string): Promise<DynamicDetail> {
  const data = await apiGet<any>('/x/polymer/web-dynamic/v1/detail', { id });
  const item = data?.item ?? {};
  const dyn = item?.modules?.module_dynamic ?? {};
  const author = item?.modules?.module_author ?? {};
  const major = dyn?.major ?? {};
  const basic = item?.basic ?? {};
  const stat = item?.modules?.module_stat ?? {};

  const images: string[] = (major?.draw?.items ?? [])
    .map((i: any) => normalizeImage(i?.src ?? '', 'cover'))
    .filter(Boolean);

  const archive =
    major?.archive?.bvid &&
    (major.type === 'MAJOR_TYPE_ARCHIVE' || major.type === 'MAJOR_TYPE_PGC')
      ? {
          bvid: String(major.archive.bvid),
          title: String(major.archive.title ?? ''),
          cover: normalizeImage(major.archive.cover ?? '', 'cover'),
          duration: parseClock(major.archive.duration_text),
          play: Number(major.archive.stat?.play ?? 0),
        }
      : null;

  return {
    id,
    text: stripHtml(String(dyn?.desc?.text ?? '')),
    pubTime: Number(author?.pub_ts ?? 0),
    author: {
      mid: Number(author?.mid ?? basic?.uid ?? 0),
      name: String(author?.name ?? ''),
      face: normalizeImage(author?.face ?? '', 'avatar'),
    },
    images,
    archive,
    stat: {
      forward: Number(stat?.forward?.count ?? 0),
      comment: Number(stat?.comment?.count ?? 0),
      like: Number(stat?.like?.count ?? 0),
    },
    commentType: Number(basic?.comment_type ?? 11),
    commentOid: String(basic?.comment_id_str ?? id),
  };
}

/* ---------------- 消息中心 ---------------- */

export type MsgKind = 'reply' | 'at' | 'like' | 'system';

export interface MsgItem {
  /** 唯一 id（不同 tab 用 kind 前缀区分） */
  id: string;
  kind: MsgKind;
  avatar: string;
  uname: string;
  text: string;
  /** unix 秒 */
  time: number;
  /** 关联内容标题（视频标题 / 专栏标题等） */
  title: string;
  /** bilibili:// 跳转地址（网页链接形态的 uri 也放这里） */
  uri: string;
  /** 解析出的 bvid（能从链接里直接拿到时优先用，省一次 aid→bvid 请求） */
  bvid: string;
  /** 解析出的 aid（视频类消息） */
  aid: number;
  /** 解析出的动态 id */
  dynId: string;
}

export interface MsgPage {
  items: MsgItem[];
  hasMore: boolean;
}

/** msgfeed 接口要求带 mobi_app/platform/build，否则返回 -400 */
const MSG_EXTRA = { mobi_app: 'web', platform: 'web', build: 0 };

/**
 * 解析消息的跳转信息。
 * 注意：真实接口里 `item.uri` 常常是网页链接（https://www.bilibili.com/video/BV...），
 * 真正可用的协议地址在 `item.native_uri`（bilibili://video/<aid>?...，数字是 aid 不是 bvid）。
 * 所以两个字段都要解析，并且优先从网页链接里直接提取 BV 号。
 */
function parseMsgUri(...uris: string[]): { aid: number; dynId: string; bvid: string } {
  let aid = 0;
  let dynId = '';
  let bvid = '';
  for (const uri of uris) {
    if (!uri) continue;
    if (!aid) {
      const video = /bilibili:\/\/video\/(\d+)/.exec(uri);
      if (video) aid = Number(video[1]);
    }
    if (!bvid) {
      const bv = /bilibili\.com\/video\/(BV[0-9A-Za-z]+)/.exec(uri);
      if (bv) bvid = bv[1];
    }
    if (!dynId) {
      const dynamic =
        /bilibili:\/\/dynamic\/(\d+)/.exec(uri) ||
        /bilibili:\/\/comment\/detail\/17\/(\d+)/.exec(uri) ||
        /t\.bilibili\.com\/(\d+)/.exec(uri);
      if (dynamic) dynId = dynamic[1];
    }
  }
  return { aid, dynId, bvid };
}

/** 各 tab 对应的接口路径（系统消息是 sys_msg，不是 system） */
const MSG_PATHS: Record<MsgKind, string> = {
  reply: '/x/msgfeed/reply',
  at: '/x/msgfeed/at',
  like: '/x/msgfeed/like',
  system: '/x/msgfeed/sys_msg',
};

export async function getMsgFeed(kind: MsgKind, pn: number): Promise<MsgPage> {
  const data = await apiGet<any>(MSG_PATHS[kind], { pn, ps: 20, ...MSG_EXTRA });
  const list = Array.isArray(data?.items) ? data.items : [];
  const items: MsgItem[] = list.map((it: any) => {
    const uri = String(it?.item?.uri ?? '');
    const nativeUri = String(it?.item?.native_uri ?? '');
    const { aid, dynId, bvid } = parseMsgUri(nativeUri, uri);
    const replyText = String(it?.reply?.content?.message ?? '');
    const base = {
      id: `${kind}-${it?.id ?? it?.id_str ?? ''}`,
      kind,
      text: '',
      time: Number(it?.ctime ?? it?.at_time ?? it?.time ?? 0),
      title: String(it?.item?.title ?? ''),
      uri,
      bvid,
      aid,
      dynId,
    };
    if (kind === 'like') {
      const users: any[] = Array.isArray(it?.users) ? it.users : [];
      const first = users[0] ?? {};
      return {
        ...base,
        avatar: normalizeImage(first.avatar ?? '', 'avatar'),
        uname: String(first.nickname ?? ''),
        text:
          users.length > 1
            ? `${users.length} 人赞了你`
            : `${first.nickname ?? '有人'} 赞了你`,
      };
    }
    if (kind === 'system') {
      return {
        ...base,
        avatar: '',
        uname: String(it?.title ?? '系统通知'),
        text: stripHtml(replyText || String(it?.content ?? '')),
      };
    }
    return {
      ...base,
      avatar: normalizeImage(it?.user?.avatar ?? '', 'avatar'),
      uname: String(it?.user?.nickname ?? ''),
      text: stripHtml(replyText || String(it?.item?.source_content ?? '')),
    };
  });
  return { items: items.filter((m) => m.id && (m.text || m.title)), hasMore: items.length >= 20 };
}

/** 各 tab 未读数 */
export async function getMsgUnread(): Promise<{
  reply: number;
  at: number;
  like: number;
  system: number;
  total: number;
}> {
  const data = await apiGet<any>('/x/msgfeed/unread', MSG_EXTRA);
  const reply = Number(data?.reply ?? 0);
  const at = Number(data?.at ?? 0);
  const like = Number(data?.like ?? 0);
  const system = Number(data?.sys_msg ?? 0);
  return { reply, at, like, system, total: reply + at + like + system };
}

/** aid → bvid（消息里的跳转地址只有 aid） */
export async function getBvidByAid(aid: number): Promise<string> {
  const data = await apiGet<any>('/x/web-interface/view', { aid });
  const bvid = String(data?.bvid ?? '');
  if (!bvid) throw new ApiError(-404, '视频不存在或已被删除');
  return bvid;
}
