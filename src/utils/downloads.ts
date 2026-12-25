import { useSyncExternalStore } from 'react';
import { Directory, DownloadTask, File, Paths } from 'expo-file-system';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  QualityOption,
  DashTrack,
  getDashPlayInfo,
  getPlayUrl,
  isDashQuality,
} from '../api/bilibili';
import { cookieHeader } from '../api/client';

/**
 * 离线缓存（不写相册，全部放在应用沙盒 document/downloads 下）
 *
 * 目录结构：
 *   downloads/<bvid>-<cid>-<qn>/video.mp4   已完成的可播放文件
 *
 * 清单（标题/封面/清晰度/状态）存 AsyncStorage，进度只放内存，避免频繁落盘。
 */

const INDEX_KEY = 'bilimobile.downloads';
const ROOT_DIR = 'downloads';

/**
 * 下载请求头：B 站视频节点会校验 Referer，并且会拒绝移动端 Chrome UA，
 * 所以下载统一用桌面 UA + Referer（实测 m4s/mp4 均可 206）。
 */
const DL_HEADERS: Record<string, string> = {
  Referer: 'https://www.bilibili.com/',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
};

export type DownloadState = 'downloading' | 'paused' | 'done' | 'failed';

export interface DownloadMeta {
  bvid: string;
  cid: number;
  aid: number;
  title: string;
  cover: string;
  owner: string;
  duration: number;
}

export interface DownloadItem extends DownloadMeta {
  id: string;
  qn: number;
  qualityLabel: string;
  state: DownloadState;
  /** 已下载字节数 */
  bytes: number;
  /** 总字节数，0 表示服务端没给 Content-Length */
  total: number;
  /** 完成后的本地文件 URI，未完成时为空 */
  fileUri: string;
  createdAt: number;
  error?: string;
}

/**
 * 下载源。mp4 = 单文件直链（360P/720P）；
 * dash = 音视频分离（1080P 及以上），需要分别下载后生成本地 MPD 才能播。
 * 上层只依赖这个联合类型，将来补 DASH 分支不用改调用方。
 */
export type DownloadSource =
  | { kind: 'mp4'; url: string }
  | { kind: 'dash'; video: DashTrack; audio: DashTrack };

/* ---------------- 存储 ---------------- */

function itemDir(id: string): Directory {
  return new Directory(Paths.document, ROOT_DIR, id);
}

/* ---------------- 内存 store ---------------- */

let items: DownloadItem[] = [];
const listeners = new Set<() => void>();
const tasks: Record<string, DownloadTask> = {};
/** 每个任务上次刷新进度的时间，用来节流重渲染 */
const progressAtRef: Record<string, number> = {};
let hydratePromise: Promise<void> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let chain: Promise<void> = Promise.resolve();

function emit() {
  listeners.forEach((l) => l());
}

function patch(id: string, next: Partial<DownloadItem>) {
  items = items.map((it) => (it.id === id ? { ...it, ...next } : it));
  emit();
}

function persist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    AsyncStorage.setItem(INDEX_KEY, JSON.stringify(items)).catch(() => {});
  }, 300);
}

/** 串行下载，避免多个任务同时抢带宽 */
function enqueue(fn: () => Promise<void>) {
  chain = chain.then(fn, fn);
}

export function subscribeDownloads(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getDownloads(): DownloadItem[] {
  return items;
}

export function useDownloads(): DownloadItem[] {
  return useSyncExternalStore(subscribeDownloads, getDownloads, getDownloads);
}

/** 从本地清单恢复；中断的任务标记为失败，文件丢失的也标记失败 */
export function hydrateDownloads(): Promise<void> {
  if (!hydratePromise) hydratePromise = doHydrate();
  return hydratePromise;
}

async function doHydrate(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(INDEX_KEY);
    if (!raw) return;
    const saved: DownloadItem[] = JSON.parse(raw);
    if (!Array.isArray(saved)) return;
    items = saved.map((it) => {
      if (it.state !== 'done') return { ...it, state: 'failed', error: '下载已中断' };
      const f = new File(it.fileUri);
      if (!f.exists) return { ...it, state: 'failed', error: '缓存文件已丢失' };
      return { ...it, bytes: f.size, total: f.size };
    });
    emit();
  } catch {
    // 清单损坏就当没有缓存
  }
}

/* ---------------- 解析下载源 ---------------- */

/**
 * 按清晰度解析下载源。
 * 1080P 及以上是 DASH 音视频分离流，这里先把轨道取出来占位，
 * 真正的「双流下载 + 本地 MPD」留到 1080P 功能一起做。
 */
export async function resolveDownloadSource(
  bvid: string,
  cid: number,
  qn: number,
): Promise<DownloadSource> {
  if (!isDashQuality(qn)) {
    const { url } = await getPlayUrl(bvid, cid, qn);
    return { kind: 'mp4', url };
  }
  const info = await getDashPlayInfo(bvid, cid);
  const video = info.videos.find((v) => v.id === qn);
  const audio = info.audios[0];
  if (!video || !audio) throw new Error('该清晰度暂不可用');
  return { kind: 'dash', video, audio };
}

/** 下载面板用的清晰度列表；拿不到 DASH 信息时退回 720P/360P */
export async function getDownloadQualities(bvid: string, cid: number): Promise<QualityOption[]> {
  try {
    const info = await getDashPlayInfo(bvid, cid);
    if (info.qualities.length) return info.qualities;
  } catch {
    // ignore：未登录或接口异常时用下面的兜底档位
  }
  return [
    { qn: 64, label: '高清 720P', dash: false },
    { qn: 16, label: '流畅 360P', dash: false },
  ];
}

/* ---------------- 下载 ---------------- */

async function runDownload(id: string, meta: DownloadMeta, quality: QualityOption) {
  const dir = itemDir(id);
  const current = () => items.find((it) => it.id === id);
  try {
    // 排队期间被暂停 / 删除：直接跳过，等 resumeDownload 重新入队
    if (!current() || current()!.state === 'paused') return;
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const src = await resolveDownloadSource(meta.bvid, meta.cid, quality.qn);
    if (src.kind !== 'mp4') throw new Error('该清晰度暂不支持缓存');

    const dest = new File(dir, 'video.mp4');
    const task = File.createDownloadTask(src.url, dest, {
      headers: { ...DL_HEADERS, Cookie: cookieHeader() },
      onProgress: ({ bytesWritten, totalBytes }) => {
        const total = totalBytes > 0 ? totalBytes : 0;
        // 进度只更新内存，节流刷新避免每个 chunk 都重渲染
        const now = Date.now();
        const prev = items.find((it) => it.id === id);
        if (!prev) return;
        items = items.map((it) => (it.id === id ? { ...it, bytes: bytesWritten, total } : it));
        if (now - (progressAtRef[id] || 0) > 300) {
          progressAtRef[id] = now;
          emit();
        }
      },
    });
    tasks[id] = task;
    const file = await task.downloadAsync();
    if (!file) {
      // 被暂停：任务实例保留在 tasks 里，等 resumeAsync 继续
      if (current()?.state === 'paused') return;
      throw new Error('下载已取消');
    }
    delete tasks[id];
    patch(id, {
      state: 'done',
      bytes: file.size,
      total: file.size,
      fileUri: file.uri,
      error: undefined,
    });
    persist();
  } catch (e: any) {
    delete tasks[id];
    // 暂停过程中的中断不算失败
    if (current()?.state === 'paused') return;
    // 已被删除（删除时 task.cancel 会让 downloadAsync 抛错）
    if (!current()) return;
    patch(id, { state: 'failed', error: String(e?.message || '下载失败') });
    persist();
    try {
      const d = itemDir(id);
      if (d.exists) d.delete();
    } catch {
      // 残留文件清理失败不影响清单
    }
  }
}

export function downloadId(bvid: string, cid: number, qn: number) {
  return `${bvid}-${cid}-${qn}`;
}

/** 加入缓存队列；同清晰度重复点击会直接返回已有任务 */
export async function startDownload(
  meta: DownloadMeta,
  quality: QualityOption,
): Promise<DownloadItem> {
  await hydrateDownloads();
  const id = downloadId(meta.bvid, meta.cid, quality.qn);
  const exist = items.find((it) => it.id === id);
  if (exist) {
    if (exist.state === 'downloading') throw new Error('该清晰度正在缓存中');
    if (exist.state === 'done') return exist;
    removeDownload(id);
  }

  const item: DownloadItem = {
    id,
    ...meta,
    qn: quality.qn,
    qualityLabel: quality.label,
    state: 'downloading',
    bytes: 0,
    total: 0,
    fileUri: '',
    createdAt: Date.now(),
  };
  items = [item, ...items];
  emit();
  persist();
  enqueue(() => runDownload(id, meta, quality));
  return item;
}

export function removeDownload(id: string) {
  const task = tasks[id];
  if (task) {
    try {
      task.cancel();
    } catch {
      // ignore
    }
    delete tasks[id];
  }
  try {
    const dir = itemDir(id);
    if (dir.exists) dir.delete();
  } catch {
    // 文件已不存在
  }
  items = items.filter((it) => it.id !== id);
  emit();
  persist();
}

/** 该视频是否已有缓存（用于按钮状态） */
export function findDownload(bvid: string, cid: number) {
  return items.find((it) => it.bvid === bvid && it.cid === cid && it.state === 'done');
}

/* ---------------- 暂停 / 继续 / 重试 ---------------- */

function metaOf(item: DownloadItem): DownloadMeta {
  return {
    bvid: item.bvid,
    cid: item.cid,
    aid: item.aid,
    title: item.title,
    cover: item.cover,
    owner: item.owner,
    duration: item.duration,
  };
}

/** 暂停：正在下载的调用原生暂停，还在排队的直接改状态（runDownload 会跳过） */
export async function pauseDownload(id: string) {
  const item = items.find((it) => it.id === id);
  if (!item || item.state !== 'downloading') return;
  patch(id, { state: 'paused' });
  persist();
  const task = tasks[id];
  if (task) {
    try {
      await task.pauseAsync();
    } catch {
      // 原生不支持续传时退化为「继续时重下」
    }
  }
}

/** 继续：有暂停的任务实例就原生续传，否则重新入队从头下载 */
export async function resumeDownload(id: string) {
  const item = items.find((it) => it.id === id);
  if (!item || item.state !== 'paused') return;
  patch(id, { state: 'downloading' });
  persist();
  const task = tasks[id];
  if (!task) {
    enqueue(() => runDownload(id, metaOf(item), { qn: item.qn, label: item.qualityLabel, dash: false }));
    return;
  }
  try {
    const file = await task.resumeAsync();
    if (!file) {
      if (items.find((it) => it.id === id)?.state === 'paused') return;
      throw new Error('下载已取消');
    }
    delete tasks[id];
    patch(id, {
      state: 'done',
      bytes: file.size,
      total: file.size,
      fileUri: file.uri,
      error: undefined,
    });
    persist();
  } catch (e: any) {
    delete tasks[id];
    if (items.find((it) => it.id === id)?.state === 'paused') return;
    patch(id, { state: 'failed', error: String(e?.message || '下载失败') });
    persist();
  }
}

/** 失败重试：清掉残留目录重新下载 */
export async function retryDownload(item: DownloadItem) {
  removeDownload(item.id);
  await startDownload(metaOf(item), {
    qn: item.qn,
    label: item.qualityLabel,
    dash: false,
  });
}

export function pauseAllDownloads() {
  items.filter((it) => it.state === 'downloading').forEach((it) => pauseDownload(it.id));
}

export function resumeAllDownloads() {
  items.filter((it) => it.state === 'paused').forEach((it) => resumeDownload(it.id));
}

/** 剩余可用磁盘空间（字节） */
export function availableDiskSpace(): number {
  try {
    return Paths.availableDiskSpace;
  } catch {
    return 0;
  }
}
