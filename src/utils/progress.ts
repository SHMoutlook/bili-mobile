import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * 本地播放进度（继续观看）
 * 只记录本机看过的视频，最多 100 条；列表按最近观看排序。
 * 不区分账号：这是「本机继续观看」，与 B 站服务端历史解耦。
 */

const KEY = 'bilimobile.progress';
const MAX = 100;

export interface WatchProgress {
  bvid: string;
  cid: number;
  aid: number;
  title: string;
  cover: string;
  owner: string;
  /** 已播放秒数 */
  position: number;
  /** 视频总时长（秒） */
  duration: number;
  updatedAt: number;
}

let list: WatchProgress[] = [];
let version = 0;
const listeners = new Set<() => void>();
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function emit() {
  version += 1;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function persistSoon() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    AsyncStorage.setItem(KEY, JSON.stringify(list)).catch(() => {});
  }, 300);
}

export function hydrateProgress(): Promise<void> {
  if (hydrated) return Promise.resolve();
  if (hydratePromise) return hydratePromise;
  hydratePromise = AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (Array.isArray(saved)) list = saved.filter((x) => x?.bvid);
    })
    .catch(() => {
      // 记录损坏当作没有记录
    })
    .finally(() => {
      hydrated = true;
      hydratePromise = null;
      emit();
    });
  return hydratePromise;
}

export function getProgress(bvid: string): WatchProgress | undefined {
  return list.find((x) => x.bvid === bvid);
}

export function saveProgress(entry: WatchProgress) {
  list = [entry, ...list.filter((x) => x.bvid !== entry.bvid)].slice(0, MAX);
  emit();
  persistSoon();
}

/** 删除某条记录；不传 bvid 则清空全部 */
export function clearProgress(bvid?: string) {
  list = bvid ? list.filter((x) => x.bvid !== bvid) : [];
  emit();
  persistSoon();
}

export function useProgressList(): WatchProgress[] {
  useSyncExternalStore(subscribe, () => version, () => version);
  return list;
}
