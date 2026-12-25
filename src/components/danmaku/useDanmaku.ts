import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing } from 'react-native';
import { getDanmaku, DanmakuItem } from '../../api/bilibili';
import { LANE_H, MAX_SCROLL, SCROLL_MS, STATIC_MS } from './constants';
import type { DanmakuProgress, ScrollDmItem, StaticDmItem } from './types';

function colorToHex(c: number): string {
  return `#${(c >>> 0).toString(16).padStart(6, '0').slice(-6)}`;
}

export interface UseDanmakuOptions {
  /** 当前分 P 的 cid，变化时自动清空并重新拉取 */
  cid: number;
  /** 弹幕开关 */
  enabled: boolean;
  /** 弹幕轨道高度（决定车道数量） */
  height: number;
}

/**
 * 弹幕引擎（纯逻辑，不渲染、不依赖播放器实例）。
 * 播放器只通过 tick(progress) 每 250ms 喂一次进度，引擎自己处理：
 * 发射时机、车道分配、暂停冻结、倍速同步、回退 seek 重置。
 * 渲染交给 DanmakuLayer，位置交给调用方。
 */
export function useDanmaku({ cid, enabled, height }: UseDanmakuOptions) {
  const [scrollDms, setScrollDms] = useState<ScrollDmItem[]>([]);
  const [staticDms, setStaticDms] = useState<StaticDmItem[]>([]);
  const [duration, setDuration] = useState(0);

  const durationRef = useRef(0);
  const dmListRef = useRef<DanmakuItem[]>([]);
  const dmPointerRef = useRef(0);
  const lastTimeRef = useRef(0);
  const dmKeyRef = useRef(0);
  const laneBusyRef = useRef<number[]>([]);
  const topBusyRef = useRef(0);
  const bottomBusyRef = useRef(0);
  const scrollRegistry = useRef(new Map<string, ScrollDmItem>());
  const staticRegistry = useRef(new Map<string, StaticDmItem>());
  const speedRef = useRef(1);
  const playingRef = useRef(false);
  const enabledRef = useRef(enabled);
  const heightRef = useRef(height);
  const loadedCidRef = useRef(0);

  /* ---------- 滚动项动画控制（暂停冻结 / 倍速同步） ---------- */
  const removeScrollDm = useCallback((key: string) => {
    const it = scrollRegistry.current.get(key);
    if (it) {
      it.animation?.stop();
      scrollRegistry.current.delete(key);
      setScrollDms((prev) => prev.filter((d) => d.key !== key));
    }
  }, []);

  const runScrollDm = useCallback(
    (it: ScrollDmItem) => {
      const remaining = ((1 - it.fraction) * SCROLL_MS) / speedRef.current;
      it.segStartWall = Date.now();
      it.animation = Animated.timing(it.anim, {
        toValue: 1,
        duration: Math.max(16, remaining),
        easing: Easing.linear,
        useNativeDriver: true,
      });
      it.animation.start(({ finished }) => {
        if (finished) removeScrollDm(it.key);
      });
    },
    [removeScrollDm],
  );

  const freezeScrollDm = useCallback((it: ScrollDmItem) => {
    it.animation?.stop();
    const elapsed = Date.now() - it.segStartWall;
    const segDuration = ((1 - it.fraction) * SCROLL_MS) / speedRef.current || 1;
    const gained = Math.min(1 - it.fraction, (elapsed / segDuration) * (1 - it.fraction));
    it.fraction = Math.min(1, it.fraction + gained);
    it.anim.setValue(it.fraction);
    it.animation = null;
  }, []);

  const pauseAllDm = useCallback(() => {
    scrollRegistry.current.forEach(freezeScrollDm);
    staticRegistry.current.forEach((it) => {
      if (it.timeoutId) clearTimeout(it.timeoutId);
      it.timeoutId = null;
      it.remainingMs = Math.max(0, it.deadline - Date.now());
    });
  }, [freezeScrollDm]);

  const removeStaticDm = useCallback((key: string) => {
    const it = staticRegistry.current.get(key);
    if (it) {
      if (it.timeoutId) clearTimeout(it.timeoutId);
      staticRegistry.current.delete(key);
      setStaticDms((prev) => prev.filter((d) => d.key !== key));
    }
  }, []);

  const resumeAllDm = useCallback(() => {
    scrollRegistry.current.forEach((it) => {
      if (!it.animation) runScrollDm(it);
    });
    staticRegistry.current.forEach((it) => {
      if (!it.timeoutId) {
        it.deadline = Date.now() + it.remainingMs;
        it.timeoutId = setTimeout(() => removeStaticDm(it.key), Math.max(16, it.remainingMs));
      }
    });
  }, [runScrollDm, removeStaticDm]);

  const clearAllDm = useCallback(() => {
    scrollRegistry.current.forEach((it) => it.animation?.stop());
    scrollRegistry.current.clear();
    staticRegistry.current.forEach((it) => it.timeoutId && clearTimeout(it.timeoutId));
    staticRegistry.current.clear();
    setScrollDms([]);
    setStaticDms([]);
  }, []);

  /* 弹幕组件挂载完成 → 启动其动画（若正处于暂停则由 resumeAllDm 拉起） */
  const onScrollDmMounted = useCallback(
    (it: ScrollDmItem) => {
      if (!it.animation && playingRef.current) runScrollDm(it);
    },
    [runScrollDm],
  );

  /* ---------- 弹幕发射 ---------- */
  const emitDanmaku = useCallback(
    (now: number) => {
      const list = dmListRef.current;
      if (!list.length) return;
      const last = lastTimeRef.current;
      if (now < last - 1) {
        // 回退 seek：重置指针、清空屏幕
        let lo = 0;
        let hi = list.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (list[mid].time < now) lo = mid + 1;
          else hi = mid;
        }
        dmPointerRef.current = lo;
        clearAllDm();
      }
      lastTimeRef.current = now;
      if (!playingRef.current || !enabledRef.current) return;

      const laneCount = Math.max(3, Math.floor((heightRef.current - 60) / LANE_H));
      const nowMs = Date.now();
      const addedScroll: ScrollDmItem[] = [];
      const addedStatic: StaticDmItem[] = [];
      while (dmPointerRef.current < list.length && list[dmPointerRef.current].time <= now) {
        const d = list[dmPointerRef.current++];
        if (d.time < now - 0.8) continue;
        if (d.text.length > 60) continue;
        const colorHex = colorToHex(d.color);
        if (d.mode >= 1 && d.mode <= 3) {
          if (scrollRegistry.current.size + addedScroll.length >= MAX_SCROLL) continue;
          let lane = -1;
          for (let i = 0; i < laneCount; i++) {
            if ((laneBusyRef.current[i] || 0) <= nowMs) {
              lane = i;
              break;
            }
          }
          if (lane < 0) continue;
          laneBusyRef.current[lane] = nowMs + 1800;
          const it: ScrollDmItem = {
            key: `dm${dmKeyRef.current++}`,
            text: d.text,
            colorHex,
            lane,
            anim: new Animated.Value(0),
            fraction: 0,
            segStartWall: nowMs,
            animation: null,
          };
          scrollRegistry.current.set(it.key, it);
          addedScroll.push(it);
          // 注意：不在这里启动动画，等 ScrollDmView 挂载后通过 onScrollDmMounted 启动
        } else if (d.mode === 5 || d.mode === 4) {
          const busyRef = d.mode === 5 ? topBusyRef : bottomBusyRef;
          if (busyRef.current > nowMs) continue;
          busyRef.current = nowMs + STATIC_MS;
          const it: StaticDmItem = {
            key: `dm${dmKeyRef.current++}`,
            text: d.text,
            colorHex,
            mode: d.mode === 5 ? 'top' : 'bottom',
            timeoutId: null,
            deadline: nowMs + STATIC_MS,
            remainingMs: STATIC_MS,
          };
          it.timeoutId = setTimeout(() => removeStaticDm(it.key), STATIC_MS);
          staticRegistry.current.set(it.key, it);
          addedStatic.push(it);
        }
      }
      if (addedScroll.length) setScrollDms((prev) => prev.concat(addedScroll));
      if (addedStatic.length) setStaticDms((prev) => prev.concat(addedStatic));
    },
    [clearAllDm, removeStaticDm],
  );

  /** 播放器进度驱动：暂停/播放切换、倍速切换、发射、回退 seek 都在这里处理 */
  const tick = useCallback(
    (p: DanmakuProgress) => {
      const now = p.currentTime || 0;

      if (p.duration > 0 && Math.abs(p.duration - durationRef.current) > 0.5) {
        durationRef.current = p.duration;
        setDuration(p.duration);
      }

      const rate = p.rate || 1;
      if (Math.abs(rate - speedRef.current) >= 0.01) {
        scrollRegistry.current.forEach(freezeScrollDm);
        speedRef.current = rate;
        staticRegistry.current.forEach((it) => {
          const wasRunning = !!it.timeoutId;
          if (it.timeoutId) clearTimeout(it.timeoutId);
          it.remainingMs = Math.max(0, it.deadline - Date.now());
          it.timeoutId = null;
          if (wasRunning && playingRef.current) {
            it.deadline = Date.now() + it.remainingMs;
            it.timeoutId = setTimeout(() => removeStaticDm(it.key), Math.max(16, it.remainingMs));
          }
        });
        if (playingRef.current) scrollRegistry.current.forEach((it) => runScrollDm(it));
      }

      if (p.playing !== playingRef.current) {
        playingRef.current = p.playing;
        if (p.playing) resumeAllDm();
        else pauseAllDm();
      }

      emitDanmaku(now);
    },
    [emitDanmaku, freezeScrollDm, runScrollDm, removeStaticDm, resumeAllDm, pauseAllDm],
  );

  /* cid 变化：清空旧弹幕与指针，并等新视频时长回来后再拉取 */
  useEffect(() => {
    dmListRef.current = [];
    dmPointerRef.current = 0;
    lastTimeRef.current = 0;
    loadedCidRef.current = 0;
    durationRef.current = 0;
    setDuration(0);
    clearAllDm();
  }, [cid, clearAllDm]);

  /* 关闭弹幕：立刻清屏 */
  useEffect(() => {
    enabledRef.current = enabled;
    if (!enabled) clearAllDm();
  }, [enabled, clearAllDm]);

  /* 轨道高度变化（进出全屏）→ 车道数量跟着变 */
  useEffect(() => {
    heightRef.current = height;
  }, [height]);

  /* 拿到时长后按时长分段拉取弹幕 */
  useEffect(() => {
    if (!cid || !duration || loadedCidRef.current === cid) return;
    loadedCidRef.current = cid;
    let alive = true;
    getDanmaku(cid, duration)
      .then((list) => {
        if (alive) dmListRef.current = list;
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [cid, duration]);

  /* 卸载清理 */
  useEffect(() => () => clearAllDm(), [clearAllDm]);

  return { scrollDms, staticDms, onScrollDmMounted, tick, clear: clearAllDm };
}
