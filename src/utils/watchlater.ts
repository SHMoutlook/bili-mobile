import { useSyncExternalStore } from 'react';
import { addWatchLater, getWatchLater, removeWatchLater } from '../api/bilibili';
import { isLoggedIn } from '../api/client';

/**
 * 稍后再看的本地镜像。
 * 卡片右上角的按钮需要在列表里即时反馈「已加入 / 未加入」，
 * 服务端没有批量查询接口，这里进页面时拉一次全量列表，后续按本地集合切换。
 */

let aids = new Set<number>();
let loaded = false;
let loading: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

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

/** 拉取服务端列表（只拉一次；未登录时跳过，登录后再进页面会重试） */
export function hydrateWatchLater(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loading) return loading;
  if (!isLoggedIn()) return Promise.resolve();
  loading = getWatchLater()
    .then((items) => {
      aids = new Set(items.map((it) => it.aid));
      loaded = true;
      emit();
    })
    .catch(() => {
      // 拉取失败不阻塞页面，按钮先按未加入展示
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

export function isInWatchLater(aid: number): boolean {
  return aids.has(aid);
}

/** 切换稍后再看；先本地翻转再请求，失败时回滚 */
export async function toggleWatchLater(aid: number): Promise<boolean> {
  const next = !aids.has(aid);
  aids = new Set(aids);
  if (next) aids.add(aid);
  else aids.delete(aid);
  emit();
  try {
    if (next) await addWatchLater(aid);
    else await removeWatchLater(aid);
    return next;
  } catch (e) {
    aids = new Set(aids);
    if (next) aids.delete(aid);
    else aids.add(aid);
    emit();
    throw e;
  }
}

/** 订阅稍后再看集合变化，返回指定视频是否已加入 */
export function useInWatchLater(aid: number): boolean {
  useSyncExternalStore(subscribe, () => version, () => version);
  return aids.has(aid);
}
