import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  PanResponder,
  LayoutChangeEvent,
  BackHandler,
  Platform,
  Modal,
  ScrollView,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { VideoView, useVideoPlayer, VideoSource } from 'expo-video';
import { LinearGradient } from 'expo-linear-gradient';
import { useEvent } from 'expo';
import { Ionicons } from '@expo/vector-icons';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { WebView } from 'react-native-webview';
import { File, Paths } from 'expo-file-system';
import { getPlayUrl, getPlayerUrl, getDashPlayInfo, isDashQuality } from '../api/bilibili';
import type { QualityOption, DashPlayInfo } from '../api/bilibili';
import { buildDashManifest, shortQualityLabel } from '../utils/dash';
import { UA } from '../api/client';
import { colors } from '../theme';
import type { DanmakuProgress } from './danmaku';

const RATE_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0];
const BOOST_RATE = 2; // 长按倍速
const TAP_TIMEOUT = 280; // 双击判定窗口
const LONG_PRESS_MS = 400;

const SRC_HEADERS = { Referer: 'https://www.bilibili.com/', 'User-Agent': UA };

/**
 * DASH（自建 MPD）分片请求头：Referer 必需；UA 必须显式给一个正常值。
 *
 * 为什么 UA 不能交给播放器默认值：expo-video 的原生默认 UA 由
 * `Util.getUserAgent(context, 应用名)` 拼出，而本应用名「哔哩盒子」全为非 ASCII，
 * 会被过滤成空串，最终得到畸形 UA（形如 "/1.0 (Linux;Android 14...) ExoPlayerLib/1.5.1"），
 * B 站 CDN 对这种 UA 直接 403。实测 `Mozilla/5.0` 可稳定拿到 206。
 * （反之，完整的 Chrome/Android 浏览器 UA 也会被识别并 403，所以只用最简值。）
 */
const DASH_HEADERS = {
  Referer: 'https://www.bilibili.com/',
  'User-Agent': 'Mozilla/5.0',
};

/** 同一视频的 DASH 信息只拉一次（档位预取与真正播放共用同一个请求） */
const dashInfoCache: Record<string, Promise<DashPlayInfo>> = {};
function fetchDashInfo(bvid: string, cid: number): Promise<DashPlayInfo> {
  const key = `${bvid}-${cid}`;
  if (!dashInfoCache[key]) {
    dashInfoCache[key] = getDashPlayInfo(bvid, cid).catch((e) => {
      delete dashInfoCache[key];
      throw e;
    });
  }
  return dashInfoCache[key];
}

/** DASH 拉取失败时的兜底档位：MP4 直链能稳定播放的只有 720P / 360P */
const DEFAULT_QUALITIES: QualityOption[] = [
  { qn: 64, label: '高清 720P', dash: false },
  { qn: 16, label: '流畅 360P', dash: false },
];

function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  return `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;
}

/** 播放器对外参数：弹幕、进度回调都通过 props 接入，播放器内部不再内置弹幕实现 */
export interface VideoPlayerProps {
  bvid: string;
  aid: number;
  cid: number;
  page?: number;
  /** 弹幕开关状态（弹幕渲染在外部弹幕层，控制栏这里只负责开关按钮） */
  danmakuEnabled: boolean;
  /** 切换弹幕开关 */
  onToggleDanmaku: () => void;
  /** 每 250ms 回传一次播放进度，供外部弹幕引擎驱动 */
  onProgress?: (p: DanmakuProgress) => void;
  /** 全屏状态变化，外部据此调整弹幕层尺寸 */
  onFullscreenChange?: (fullscreen: boolean) => void;
  /** 视频实际像素尺寸，加载完成后回传一次（外部据此让容器跟随视频比例） */
  onVideoSize?: (size: { width: number; height: number }) => void;
  /** 本地缓存源：传入后直接播放本地文件，并把清晰度锁定在该档 */
  localSource?: { uri: string; qn: number; label: string } | null;
  /** 首次加载完成后从该秒数开始播放（续播）；同一视频内切清晰度不会重复应用 */
  startTime?: number;
  /** 播放到结尾 */
  onEnded?: () => void;
  /** 自动连播偏好（控制面板里的开关） */
  autoNext?: boolean;
  onToggleAutoNext?: () => void;
}

export default function VideoPlayer({
  bvid,
  aid,
  cid,
  page = 1,
  danmakuEnabled,
  onToggleDanmaku,
  onProgress,
  onFullscreenChange,
  onVideoSize,
  localSource,
  startTime,
  onEnded,
  autoNext,
  onToggleAutoNext,
}: VideoPlayerProps) {
  const localMode = !!localSource;
  const [sourceReady, setSourceReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [barSeeking, setBarSeeking] = useState(false);
  const [boost, setBoost] = useState(false);
  const [previewSeek, setPreviewSeek] = useState<{ time: number; delta: number } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  /* ---------- 清晰度 ----------
     B 站 MP4 直链最高只有 720P（未登录更低）；1080P/480P 只能走 DASH（音视频分离），
     这里自建一份 MPD 交给 Android ExoPlayer 播放（iOS 的 AVPlayer 不支持 DASH）。 */
  const dashSupported = Platform.OS === 'android';
  const [qualities, setQualities] = useState<QualityOption[]>(DEFAULT_QUALITIES);
  const [quality, setQuality] = useState(64);
  /* 播放设置面板：弹幕/倍速/清晰度统一收进一个「…」按钮 */
  const [menu, setMenu] = useState<'none' | 'root' | 'rate' | 'quality'>('none');
  const [qualityTip, setQualityTip] = useState('');

  /* ---------- 播放失败诊断 ----------
     用户设备上失败时无法看 logcat，这里把失败现场（错误信息、MPD 片段、档位等）
     收集成纯文本，弹窗展示并可一键复制，方便直接贴回开发侧定位。 */
  const [diag, setDiag] = useState('');
  const lastErrorRef = useRef('');
  const mpdInfoRef = useRef<{ uri: string; xml: string; qn: number } | null>(null);

  const player = useVideoPlayer(null);
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const { status } = useEvent(player, 'statusChange', {
    status: player.status,
  });
  const { playbackRate } = useEvent(player, 'playbackRateChange', {
    playbackRate: player.playbackRate,
  });

  /* 倍速时保持音调不变（Android 上 expo-video 默认关闭，文档标注有误） */
  useEffect(() => {
    player.preservesPitch = true;
  }, [player]);

  /* ---------- refs ---------- */
  const rateBeforeBoostRef = useRef(1);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const barWidthRef = useRef(1);
  const durationRef = useRef(0);
  const viewWRef = useRef(1);
  const currentTimeRef = useRef(0);
  const previewRef = useRef<{ time: number } | null>(null);
  const dragBaseRef = useRef({ dx: 0, time: 0 });
  const lastTapRef = useRef(0);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const qualityTipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* 面板打开状态镜像：自动隐藏定时器据此判断 */
  const menuRef = useRef<'none' | 'root' | 'rate' | 'quality'>('none');
  /* 清晰度相关：DASH 信息缓存、当前清晰度镜像、失败回退标记、已加载源标识 */
  const dashRef = useRef<DashPlayInfo | null>(null);
  const dashKeyRef = useRef('');
  const qualityRef = useRef(64);
  const fallbackTriedRef = useRef(false);
  const loadedKeyRef = useRef('');
  /* 待应用的续播位置：Android 上 replaceAsync 在 prepare() 后立即 resolve，
     媒体还没 READY 时写入的 currentTime 可能被后续源准备流程吞掉，
     因此在 status 变成 readyToPlay 时再补一次 seek（只补一次）。 */
  const pendingSeekRef = useRef<number | null>(null);

  /* 已上报的视频尺寸（用 key 去重，避免每帧重复回调） */
  const sizeKeyRef = useRef('');
  const onVideoSizeRef = useRef(onVideoSize);
  useEffect(() => {
    onVideoSizeRef.current = onVideoSize;
  }, [onVideoSize]);

  /* 播放源标识：本地模式只跟缓存文件绑定，网络模式跟清晰度绑定 */
  const sourceKey = localSource ? `local:${localSource.uri}` : `net:${quality}`;

  /* ---------- 加载播放源 ----------
     同一视频内切换清晰度时保留播放位置；换视频则重置。
     1080P/480P 走 DASH：拉 DASH 信息 → 自建 MPD 写本地 → 交给 ExoPlayer。
     加载/解码失败自动回退 720P（MP4 直链），不直接掉进 WebView。 */
  useEffect(() => {
    let alive = true;
    const key = `${bvid}-${cid}-${sourceKey}`;
    const sameVideo = loadedKeyRef.current.startsWith(`${bvid}-${cid}-`);
    loadedKeyRef.current = key;

    if (!sameVideo) {
      setCurrentTime(0);
      setDuration(0);
      durationRef.current = 0;
      sizeKeyRef.current = '';
      dashRef.current = null;
      dashKeyRef.current = '';
      fallbackTriedRef.current = false;
      setQualities(DEFAULT_QUALITIES);
      setMenu('none');
      if (localSource) {
        // 本地缓存：清晰度直接对齐缓存档位，不做「归位 720P」的重载
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (quality !== localSource.qn) setQuality(localSource.qn);
      } else if (quality !== 64) {
        // 换视频时先把清晰度归位到 720P，避免拿着上一个视频的 DASH 缓存去拼 MPD
        setQuality(64);
        return;
      }
    }

    const resumeTime = sameVideo
      ? player.currentTime || 0
      : startTime && startTime > 0.3
        ? startTime
        : 0;
    const resumePlaying = sameVideo ? player.playing : true;

    setSourceReady(false);
    setLoadError('');

    (async () => {
      try {
        let src: VideoSource;
        const useDash = !localSource && dashSupported && isDashQuality(quality);
        if (localSource) {
          // 缓存文件是单文件 MP4，交给 ExoPlayer 走渐进式播放
          src = { uri: localSource.uri };
        } else if (useDash) {
          const vkey = `${bvid}-${cid}`;
          let info = dashRef.current;
          if (!info || dashKeyRef.current !== vkey) {
            info = await fetchDashInfo(bvid, cid);
            dashRef.current = info;
            dashKeyRef.current = vkey;
          }
          if (!alive) return;
          if (info.qualities.length) {
            // iOS 的 AVPlayer 不支持 DASH，只列出能走 MP4 直链的档位
            setQualities(dashSupported ? info.qualities : info.qualities.filter((q) => !q.dash));
          }
          const manifest = buildDashManifest(info, quality);
          if (!manifest) throw new Error('该清晰度暂不可用（MPD 生成失败）');
          const file = new File(Paths.cache, `bili_${bvid}_${cid}_${quality}_${Date.now()}.mpd`);
          await file.write(manifest.xml);
          // 记录现场，失败时随诊断弹窗一起带出
          mpdInfoRef.current = { uri: file.uri, xml: manifest.xml, qn: quality };
          // 本地文件 URI 没有标准扩展名推断的保障，显式声明为 DASH
          src = { uri: file.uri, contentType: 'dash', headers: DASH_HEADERS };
        } else {
          const info = await getPlayUrl(bvid, cid, quality);
          src = { uri: info.url, headers: SRC_HEADERS };
        }
        if (!alive) return;
        await player.replaceAsync(src);
        if (!alive) return;
        if (resumeTime > 0.3) {
          pendingSeekRef.current = resumeTime;
          player.currentTime = resumeTime;
          currentTimeRef.current = resumeTime;
          setCurrentTime(resumeTime);
        } else {
          pendingSeekRef.current = null;
        }
        if (resumePlaying) player.play();
        setSourceReady(true);
      } catch (e: any) {
        if (!alive) return;
        // 先记录失败现场再看是否回退，保证诊断弹窗能带出真实原因
        if (!localMode && isDashQuality(qualityRef.current)) setDiag(buildDiag('加载播放源失败', e));
        if (tryDashFallback()) return;
        setLoadError(e?.message || '播放地址获取失败');
      }
    })();

    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bvid, cid, sourceKey]);

  /* 档位预取：进入视频就拉一次 DASH 信息，否则菜单里只会有 720P/360P 两个兜底档 */
  useEffect(() => {
    if (!dashSupported || localMode) return;
    let alive = true;
    const vkey = `${bvid}-${cid}`;
    fetchDashInfo(bvid, cid)
      .then((info) => {
        if (!alive) return;
        dashRef.current = info;
        dashKeyRef.current = vkey;
        if (info.qualities.length) setQualities(info.qualities);
      })
      .catch(() => {
        // 拉不到就维持 720P/360P 兜底档，不影响正常播放
      });
    return () => {
      alive = false;
    };
  }, [bvid, cid, dashSupported, localMode]);

  /** DASH 档位失败时回退 720P；返回 true 表示已经触发回退（本地缓存不回退，避免偷偷走网络） */
  function tryDashFallback(): boolean {
    if (localMode) return false;
    if (!dashSupported || !isDashQuality(qualityRef.current) || fallbackTriedRef.current) return false;
    fallbackTriedRef.current = true;
    showQualityTip('该清晰度播放失败，已回退 720P');
    setQuality(64);
    return true;
  }

  const showQualityTip = useCallback((msg: string) => {
    setQualityTip(msg);
    if (qualityTipTimerRef.current) clearTimeout(qualityTipTimerRef.current);
    qualityTipTimerRef.current = setTimeout(() => setQualityTip(''), 2800);
  }, []);

  /* 记录 ExoPlayer 的真实错误信息（statusChange 的 payload.error.message 里含 Response code 等） */
  useEffect(() => {
    const sub = player.addListener('statusChange', (payload: any) => {
      const msg = payload?.error?.message;
      if (payload?.status === 'error' && msg) lastErrorRef.current = String(msg);
    });
    return () => sub.remove();
  }, [player]);

  /** 组装诊断文本：阶段 + 环境 + 档位 + 错误 + MPD 片段 */
  const buildDiag = useCallback(
    (stage: string, err?: any) => {
      const qn = qualityRef.current;
      const lines: string[] = [];
      lines.push(`[阶段] ${stage}`);
      lines.push(`[时间] ${new Date().toISOString()}`);
      lines.push(`[应用] v${Constants.expoConfig?.version ?? '?'} / ${Platform.OS} ${String(Platform.Version)}`);
      lines.push(`[视频] bvid=${bvid} cid=${cid} page=${page}`);
      lines.push(`[档位] qn=${qn} isDash=${isDashQuality(qn)} localMode=${localMode}`);
      lines.push(`[播放器状态] ${player.status}`);
      lines.push(`[错误] ${err?.message || lastErrorRef.current || '（无）'}`);
      if (isDashQuality(qn)) lines.push('[DASH请求头] Referer=https://www.bilibili.com/ + User-Agent=Mozilla/5.0');
      if (err?.stack) lines.push(`[堆栈] ${String(err.stack).slice(0, 500)}`);
      const mpd = mpdInfoRef.current;
      if (mpd) {
        lines.push(`[MPD] ${mpd.uri}`);
        lines.push(`[MPD内容前1200字]\n${mpd.xml.slice(0, 1200)}`);
      } else {
        lines.push('[MPD] （本次未生成）');
      }
      return lines.join('\n');
    },
    [bvid, cid, page, localMode, player],
  );

  /* 媒体真正就绪后补一次续播 seek：见 pendingSeekRef 的注释 */
  useEffect(() => {
    if (status !== 'readyToPlay') return;
    const target = pendingSeekRef.current;
    if (target == null) return;
    pendingSeekRef.current = null;
    // 立刻写入的 seek 已经生效（位置接近目标）就不重复 seek，避免打断刚开始的播放
    if (Math.abs((player.currentTime || 0) - target) > 3) {
      player.currentTime = target;
      currentTimeRef.current = target;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCurrentTime(target);
    }
  }, [status, player]);

  /* 播放出错：DASH 档先回退 720P，仍失败才报错 */
  useEffect(() => {
    if (status !== 'error') return;
    // 非本地模式：把错误现场弹出来（含 ExoPlayer 的 message，如 Response code: 403）
    if (!localMode) setDiag(buildDiag('播放器错误（ExoPlayer）'));
    if (tryDashFallback()) return;
    setLoadError('播放失败');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  qualityRef.current = quality;

  /* 卸载清理 */
  useEffect(
    () => () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      if (qualityTipTimerRef.current) clearTimeout(qualityTipTimerRef.current);
    },
    [],
  );

  /* ---------- 进度轮询：驱动进度条 + 回传外部弹幕引擎 ---------- */
  const progressRef = useRef(onProgress);
  useEffect(() => {
    progressRef.current = onProgress;
  }, [onProgress]);

  useEffect(() => {
    const t = setInterval(() => {
      const ct = player.currentTime || 0;
      currentTimeRef.current = ct;
      // 拖进度条期间冻结回写：原生 seek 是异步的，此时读到的是旧进度，
      // 回写会把界面从拖拽位置拉回旧位置，造成进度条来回乱跳
      if (!barSeekingRef.current) {
        setCurrentTime((prev) => (Math.abs(prev - ct) > 0.2 ? ct : prev));
      }
      const dur = player.duration || 0;
      if (dur > 0 && Math.abs(dur - durationRef.current) > 0.5) {
        durationRef.current = dur;
        setDuration(dur);
      }
      progressRef.current?.({
        currentTime: ct,
        duration: dur,
        playing: player.playing,
        rate: player.playbackRate || 1,
      });

      // 视频尺寸就绪后回传一次，外部据此让播放器容器跟随视频实际宽高比
      const size = player.videoTrack?.size;
      if (size && size.width > 0 && size.height > 0) {
        const key = `${size.width}x${size.height}`;
        if (key !== sizeKeyRef.current) {
          sizeKeyRef.current = key;
          onVideoSizeRef.current?.({ width: size.width, height: size.height });
        }
      }
    }, 250);
    return () => clearInterval(t);
  }, [player]);

  /* ---------- 播放结束回调（自动连播用） ---------- */
  const onEndedRef = useRef(onEnded);
  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);
  useEffect(() => {
    const sub = player.addListener('playToEnd', () => {
      const dur = player.duration || 0;
      const ct = player.currentTime || 0;
      // 只有真的到了片尾才算「播放结束」。
      // ExoPlayer 在 seek 越界、播放出错后错误被清除时也会进入 ENDED 状态并发出该事件，
      // 这类误报直接忽略，否则会触发自动连播莫名其妙跳到下一个视频。
      if (dur <= 0 || ct < dur - 1.5) return;
      onEndedRef.current?.();
    });
    return () => sub.remove();
  }, [player]);

  /* ---------- 控制层显隐 ---------- */
  const pokeControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      // 设置面板打开时不自动隐藏，否则面板会在操作途中消失
      if (menuRef.current !== 'none') return;
      setControlsVisible(false);
    }, 3500);
  }, []);

  menuRef.current = menu;

  /** 手动切换清晰度（保留当前播放进度） */
  const selectQuality = useCallback(
    (qn: number) => {
      setMenu('none');
      fallbackTriedRef.current = false;
      pokeControls();
      if (qn !== qualityRef.current) setQuality(qn);
    },
    [pokeControls],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isPlaying && controlsVisible) pokeControls();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);

  const togglePlay = useCallback(() => {
    if (player.playing) player.pause();
    else player.play();
  }, [player]);

  const setRate = useCallback(
    (r: number) => {
      player.playbackRate = r;
      setMenu('none');
      pokeControls();
    },
    [player, pokeControls],
  );

  /* ---------- 统一手势（BiliClient 式：单击显隐 / 双击暂停 / 长按倍速 / 横滑 seek） ---------- */
  const onTap = useCallback(() => {
    const now = Date.now();
    if (now - lastTapRef.current < TAP_TIMEOUT) {
      // 双击：播放/暂停
      lastTapRef.current = 0;
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      togglePlay();
    } else {
      lastTapRef.current = now;
      singleTapTimerRef.current = setTimeout(() => {
        singleTapTimerRef.current = null;
        setMenu('none');
        setControlsVisible((v) => {
          const nv = !v;
          if (nv) pokeControls();
          return nv;
        });
      }, TAP_TIMEOUT);
    }
  }, [togglePlay, pokeControls]);

  const onLongPress = useCallback(() => {
    if (!durationRef.current) return;
    rateBeforeBoostRef.current = player.playbackRate || 1;
    player.playbackRate = BOOST_RATE;
    setBoost(true);
    setControlsVisible(false);
    setMenu('none');
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
  }, [player]);

  const onPressOut = useCallback(() => {
    if (boost) {
      player.playbackRate = rateBeforeBoostRef.current;
      setBoost(false);
    }
  }, [boost, player]);

  const commitPreviewSeek = useCallback(() => {
    const p = previewRef.current;
    previewRef.current = null;
    setPreviewSeek(null);
    if (p) {
      player.currentTime = p.time;
      currentTimeRef.current = p.time;
      setCurrentTime(p.time);
    }
  }, [player]);

  const touchPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_e, g) =>
        !previewRef.current &&
        durationRef.current > 0 &&
        Math.abs(g.dx) > 12 &&
        Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
      onPanResponderGrant: (_e, g) => {
        dragBaseRef.current = { dx: g.dx, time: currentTimeRef.current };
        previewRef.current = { time: currentTimeRef.current };
        setPreviewSeek({ time: currentTimeRef.current, delta: 0 });
        setControlsVisible(false);
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      },
      onPanResponderMove: (_e, g) => {
        const dur = durationRef.current;
        if (!dur) return;
        const dx = g.dx - dragBaseRef.current.dx;
        const target = Math.max(
          0,
          Math.min(dur, dragBaseRef.current.time + (dx / viewWRef.current) * dur),
        );
        previewRef.current = { time: target };
        setPreviewSeek({ time: target, delta: target - dragBaseRef.current.time });
      },
      onPanResponderRelease: () => commitPreviewSeekRef.current(),
      onPanResponderTerminate: () => commitPreviewSeekRef.current(),
    }),
  ).current;
  const commitPreviewSeekRef = useRef(commitPreviewSeek);
  commitPreviewSeekRef.current = commitPreviewSeek;

  /* ---------- 全屏（自绘放大壳 + 锁横屏，不走原生全屏） ---------- */
  const enterFullscreen = useCallback(() => {
    pokeControls();
    setIsFullscreen(true);
    StatusBar.setHidden(true, 'fade');
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
  }, [pokeControls]);

  const exitFullscreen = useCallback(() => {
    setIsFullscreen(false);
    StatusBar.setHidden(false, 'fade');
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) exitFullscreen();
    else enterFullscreen();
  }, [isFullscreen, enterFullscreen, exitFullscreen]);

  /* 全屏状态外传：外部弹幕层据此在「顶部固定带」和「铺满整屏」之间切换 */
  const fullscreenChangeRef = useRef(onFullscreenChange);
  useEffect(() => {
    fullscreenChangeRef.current = onFullscreenChange;
  }, [onFullscreenChange]);
  useEffect(() => {
    fullscreenChangeRef.current?.(isFullscreen);
  }, [isFullscreen]);

  /* 全屏时拦截安卓返回键 → 退出全屏 */
  useEffect(() => {
    if (!isFullscreen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      exitFullscreen();
      return true;
    });
    return () => sub.remove();
  }, [isFullscreen, exitFullscreen]);

  /* 卸载兜底：恢复竖屏和状态栏 */
  useEffect(
    () => () => {
      StatusBar.setHidden(false);
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    },
    [],
  );

  /* ---------- 底部进度条手势 ----------
     坐标一律用绝对 pageX - 进度条测得的屏幕位置：Android 上 locationX 会相对
     子元素（圆点/填充条）错误计算，拿到偏大的值会把进度直接钳到 100%。
     拖动中只更新界面显示（不发 seek 命令），松手才一次性提交，
     避免拖动过程中频繁 seek + 轮询读到旧进度回写导致的进度乱跳 */
  const barSeekingRef = useRef(false);
  const barRef = useRef<React.ComponentRef<typeof View>>(null);
  const barPageXRef = useRef(0);
  const seekByPageX = useCallback((pageX: number) => {
    const dur = durationRef.current;
    if (!dur) return;
    const ratio = Math.max(0, Math.min(1, (pageX - barPageXRef.current) / barWidthRef.current));
    const t = ratio * dur;
    currentTimeRef.current = t;
    setCurrentTime(t);
  }, []);
  const seekByPageXRef = useRef(seekByPageX);
  seekByPageXRef.current = seekByPageX;
  const commitBarSeekRef = useRef(() => {});
  commitBarSeekRef.current = () => {
    player.currentTime = currentTimeRef.current;
  };
  const barPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        barSeekingRef.current = true;
        setBarSeeking(true);
        seekByPageXRef.current(e.nativeEvent.pageX);
      },
      onPanResponderMove: (e) => seekByPageXRef.current(e.nativeEvent.pageX),
      onPanResponderRelease: (e) => {
        seekByPageXRef.current(e.nativeEvent.pageX);
        barSeekingRef.current = false;
        setBarSeeking(false);
        commitBarSeekRef.current();
      },
      onPanResponderTerminate: () => {
        barSeekingRef.current = false;
        setBarSeeking(false);
        commitBarSeekRef.current();
      },
    }),
  ).current;

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    viewWRef.current = Math.max(1, e.nativeEvent.layout.width);
  }, []);

  const fallbackUri = useMemo(() => getPlayerUrl(bvid, aid, cid, page), [bvid, aid, cid, page]);

  /* ---------- 失败诊断弹窗（可一键复制，便于把现场贴回开发侧） ---------- */
  const diagModal = (
    <Modal visible={!!diag} transparent animationType="fade" onRequestClose={() => setDiag('')}>
      <View style={styles.diagBackdrop}>
        <View style={styles.diagCard}>
          <Text style={styles.diagTitle}>播放失败诊断</Text>
          <ScrollView style={styles.diagScroll} contentContainerStyle={styles.diagScrollInner}>
            <Text style={styles.diagText} selectable>
              {diag}
            </Text>
          </ScrollView>
          <View style={styles.diagActions}>
            <Pressable
              style={[styles.diagBtn, styles.diagBtnPrimary]}
              onPress={async () => {
                await Clipboard.setStringAsync(diag);
                showQualityTip('已复制诊断信息');
              }}
            >
              <Ionicons name="copy-outline" size={15} color="#fff" />
              <Text style={styles.diagBtnText}>复制</Text>
            </Pressable>
            <Pressable style={styles.diagBtn} onPress={() => setDiag('')}>
              <Text style={styles.diagBtnText}>关闭</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );

  /* ---------- 回退：WebView 官方播放器 ---------- */
  if (loadError) {
    return (
      <View style={styles.root}>
        {diagModal}
        <WebView
          key={fallbackUri}
          source={{ uri: fallbackUri, headers: { Referer: 'https://www.bilibili.com/' } }}
          style={styles.webview}
          javaScriptEnabled
          domStorageEnabled
          allowsFullscreenVideo
          mediaPlaybackRequiresUserAction={false}
          setSupportMultipleWindows={false}
          mixedContentMode="always"
          allowsInlineMediaPlayback
        />
      </View>
    );
  }

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  /* 本地缓存模式下只保留缓存档位可选，其余档位照常列出但上锁 */
  const qualityList: QualityOption[] = localSource
    ? [
        { qn: localSource.qn, label: localSource.label, dash: false },
        ...DEFAULT_QUALITIES.filter((q) => q.qn !== localSource.qn),
      ]
    : qualities;
  const currentQualityLabel = shortQualityLabel(
    localSource
      ? localSource.label
      : qualities.find((q) => q.qn === quality)?.label ?? (quality >= 80 ? '1080P' : '720P'),
  );

  return (
    <View style={styles.root} onLayout={onLayout}>
      {diagModal}
      <VideoView
        style={styles.video}
        player={player}
        nativeControls={false}
        contentFit="contain"
        fullscreenOptions={{ enable: false }}
        // 外层要按滚动缩放播放器，SurfaceView 不支持 transform，Android 用 TextureView
        surfaceType={Platform.OS === 'android' ? 'textureView' : undefined}
      />

      {/* 触摸层：单击显隐 / 双击暂停 / 长按倍速 / 横滑 seek */}
      <View style={StyleSheet.absoluteFill} {...touchPan.panHandlers}>
        <Pressable
          style={styles.touchFill}
          onPress={onTap}
          onLongPress={onLongPress}
          onPressOut={onPressOut}
          delayLongPress={LONG_PRESS_MS}
        />
      </View>

      {/* 滑动 seek 预览卡片 */}
      {previewSeek && (
        <View style={styles.center} pointerEvents="none">
          <View style={styles.seekCard}>
            <Ionicons
              name={previewSeek.delta >= 0 ? 'play-forward' : 'play-back'}
              size={22}
              color="#fff"
            />
            <Text style={styles.seekTime}>
              {fmtTime(previewSeek.time)}
              <Text style={styles.seekTotal}> / {fmtTime(duration)}</Text>
            </Text>
            <View style={styles.seekBarBg}>
              <View
                style={[
                  styles.seekBarFill,
                  { width: `${(duration > 0 ? previewSeek.time / duration : 0) * 100}%` },
                ]}
              />
            </View>
            <Text style={styles.seekDelta}>
              {previewSeek.delta >= 0 ? '+' : '-'}
              {fmtTime(Math.abs(previewSeek.delta))}
            </Text>
          </View>
        </View>
      )}

      {/* 加载指示 */}
      {(status === 'loading' || !sourceReady) && (
        <View style={styles.center} pointerEvents="none">
          <ActivityIndicator color="#fff" size="large" />
        </View>
      )}

      {/* 长按倍速提示：只留一个 ×2，避免遮挡画面 */}
      {boost && (
        <View style={styles.boostChip} pointerEvents="none">
          <Text style={styles.boostText}>×{BOOST_RATE}</Text>
        </View>
      )}

      {/* 暂停时的大播放键 */}
      {!isPlaying && sourceReady && status !== 'loading' && (
        <View style={styles.center} pointerEvents="box-none">
          <Pressable style={styles.bigPlay} onPress={togglePlay}>
            <Ionicons name="play" size={34} color="#fff" />
          </Pressable>
        </View>
      )}

      {/* 底部控制栏：渐变背景（底部深 → 顶部透明），避免死板黑条 */}
      {controlsVisible && !previewSeek && (
        <LinearGradient colors={['transparent', 'rgba(0,0,0,0.55)']} style={styles.bottomBar}>
          <Pressable onPress={togglePlay} hitSlop={8} style={styles.ctrlBtn}>
            <Ionicons name={isPlaying ? 'pause' : 'play'} size={20} color="#fff" />
          </Pressable>
          <Text style={styles.timeText}>
            {fmtTime(currentTime)}
            <Text style={styles.timeTotal}> / {fmtTime(duration)}</Text>
          </Text>
          <View
            ref={barRef}
            style={styles.barWrap}
            onLayout={(e) => {
              barWidthRef.current = Math.max(1, e.nativeEvent.layout.width);
              // 测出进度条在屏幕上的绝对位置，手势里用 pageX 换算真实落点
              barRef.current?.measure((_x, _y, _w, _h, pageX) => {
                barPageXRef.current = pageX;
              });
            }}
            {...barPan.panHandlers}
          >
            <View style={styles.barBg}>
              <View style={[styles.barFill, { width: `${progress * 100}%` }]} />
              <View
                style={[styles.barThumb, barSeeking && styles.barThumbActive, { left: `${progress * 100}%` }]}
              />
            </View>
          </View>
          <Pressable
            onPress={() => {
              setMenu((v) => (v === 'none' ? 'root' : 'none'));
              pokeControls();
            }}
            hitSlop={8}
            style={styles.ctrlBtn}
          >
            <Ionicons name="ellipsis-horizontal" size={18} color="#fff" />
          </Pressable>
          <Pressable onPress={toggleFullscreen} hitSlop={8} style={styles.ctrlBtn}>
            <Ionicons name={isFullscreen ? 'contract' : 'expand'} size={19} color="#fff" />
          </Pressable>
        </LinearGradient>
      )}

      {/* 本地缓存角标：只放一个文件夹图标，跟随控制栏一起显示/隐藏 */}
      {controlsVisible && !previewSeek && localSource && (
        <View style={styles.localBadge} pointerEvents="none">
          <Ionicons name="folder-open" size={13} color="#fff" />
        </View>
      )}

      {/* 播放设置面板：弹幕 / 倍速 / 清晰度统一收在一个「…」按钮里 */}
      {menu !== 'none' && controlsVisible && !previewSeek && (
        <View style={styles.panel}>
          {menu === 'root' && (
            <>
              <Pressable
                style={styles.panelRow}
                onPress={() => {
                  onToggleDanmaku();
                  pokeControls();
                }}
              >
                <Text style={styles.panelRowLabel}>弹幕</Text>
                <Text style={styles.panelRowValue}>{danmakuEnabled ? '开' : '关'}</Text>
              </Pressable>
              <Pressable
                style={styles.panelRow}
                onPress={() => {
                  setMenu('rate');
                  pokeControls();
                }}
              >
                <Text style={styles.panelRowLabel}>倍速</Text>
                <View style={styles.panelRowRight}>
                  <Text style={styles.panelRowValue}>{playbackRate}x</Text>
                  <Ionicons name="chevron-forward" size={12} color="rgba(255,255,255,0.4)" />
                </View>
              </Pressable>
              <Pressable
                style={styles.panelRow}
                onPress={() => {
                  setMenu('quality');
                  pokeControls();
                }}
              >
                <Text style={styles.panelRowLabel}>清晰度</Text>
                <View style={styles.panelRowRight}>
                  <Text style={styles.panelRowValue}>{currentQualityLabel}</Text>
                  <Ionicons name="chevron-forward" size={12} color="rgba(255,255,255,0.4)" />
                </View>
              </Pressable>
              {onToggleAutoNext && (
                <Pressable
                  style={styles.panelRow}
                  onPress={() => {
                    onToggleAutoNext();
                    pokeControls();
                  }}
                >
                  <Text style={styles.panelRowLabel}>自动连播</Text>
                  <Text style={styles.panelRowValue}>{autoNext ? '开' : '关'}</Text>
                </Pressable>
              )}
            </>
          )}

          {menu === 'rate' && (
            <>
              <Pressable
                style={styles.panelHeader}
                onPress={() => {
                  setMenu('root');
                  pokeControls();
                }}
              >
                <Ionicons name="chevron-back" size={12} color="rgba(255,255,255,0.4)" />
                <Text style={styles.panelHeaderText}>倍速</Text>
              </Pressable>
              {RATE_OPTIONS.map((r) => {
                const on = Math.abs(playbackRate - r) < 0.01;
                return (
                  <Pressable
                    key={r}
                    style={[styles.panelOption, on && styles.panelOptionOn]}
                    onPress={() => setRate(r)}
                  >
                    <Text style={[styles.panelOptionText, on && styles.panelOptionTextOn]}>{r}x</Text>
                  </Pressable>
                );
              })}
            </>
          )}

          {menu === 'quality' && (
            <>
              <Pressable
                style={styles.panelHeader}
                onPress={() => {
                  setMenu('root');
                  pokeControls();
                }}
              >
                <Ionicons name="chevron-back" size={12} color="rgba(255,255,255,0.4)" />
                <Text style={styles.panelHeaderText}>清晰度</Text>
              </Pressable>
              {qualityList.map((q) => {
                const on = localSource ? q.qn === localSource.qn : q.qn === quality;
                const locked = !!localSource && q.qn !== localSource.qn;
                return (
                  <Pressable
                    key={q.qn}
                    style={[styles.panelOption, on && styles.panelOptionOn, locked && styles.panelOptionLocked]}
                    onPress={() =>
                      locked
                        ? showQualityTip('本地缓存只有这一档清晰度，其他档位不可切换')
                        : selectQuality(q.qn)
                    }
                  >
                    <Text
                      style={[
                        styles.panelOptionText,
                        on && styles.panelOptionTextOn,
                        locked && styles.panelOptionTextLocked,
                      ]}
                    >
                      {q.label}
                    </Text>
                    {locked ? (
                      <Ionicons name="lock-closed" size={11} color="rgba(255,255,255,0.35)" />
                    ) : null}
                  </Pressable>
                );
              })}
            </>
          )}
        </View>
      )}
      {/* 清晰度回退提示 */}
      {qualityTip ? (
        <View style={styles.qualityTip} pointerEvents="none">
          <Text style={styles.qualityTipText}>{qualityTip}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  video: { flex: 1 },
  webview: { flex: 1, backgroundColor: '#000' },
  touchFill: { flex: 1 },
  center: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigPlay: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 4,
  },
  boostChip: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  boostText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  seekCard: {
    backgroundColor: 'rgba(0,0,0,0.7)',
    borderRadius: 12,
    paddingHorizontal: 20,
    paddingVertical: 14,
    alignItems: 'center',
    gap: 8,
    minWidth: 190,
  },
  seekTime: { color: '#fff', fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  seekTotal: { color: 'rgba(255,255,255,0.55)', fontSize: 12 },
  seekBarBg: {
    alignSelf: 'stretch',
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    overflow: 'hidden',
  },
  seekBarFill: { height: 3, borderRadius: 2, backgroundColor: colors.accent },
  seekDelta: { color: colors.accent, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingTop: 18,
    paddingBottom: 8,
    gap: 8,
  },
  panel: {
    position: 'absolute',
    right: 8,
    bottom: 46,
    minWidth: 132,
    backgroundColor: 'rgba(0,0,0,0.9)',
    borderRadius: 10,
    paddingVertical: 4,
  },
  panelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    minWidth: 132,
  },
  panelRowLabel: { color: 'rgba(255,255,255,0.6)', fontSize: 12 },
  panelRowValue: { color: '#fff', fontSize: 12, fontWeight: '600' },
  panelRowRight: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  panelHeaderText: { color: 'rgba(255,255,255,0.55)', fontSize: 11 },
  panelOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  panelOptionOn: { backgroundColor: 'rgba(255,255,255,0.09)' },
  panelOptionLocked: { opacity: 0.55 },
  panelOptionText: { color: 'rgba(255,255,255,0.72)', fontSize: 12 },
  panelOptionTextOn: { color: colors.accent, fontWeight: '700' },
  panelOptionTextLocked: { color: 'rgba(255,255,255,0.45)' },
  localBadge: {
    position: 'absolute',
    top: 10,
    right: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 3,
  },
  qualityTip: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  qualityTipText: { color: '#fff', fontSize: 12 },
  diagBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'center', padding: 16 },
  diagCard: {
    backgroundColor: '#0E1116',
    borderRadius: 14,
    padding: 14,
    maxHeight: '80%',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#2A2F38',
  },
  diagTitle: { color: '#fff', fontSize: 15, fontWeight: '700', marginBottom: 10 },
  diagScroll: { flexGrow: 0 },
  diagScrollInner: { paddingBottom: 8 },
  diagText: {
    color: '#B9C2CF',
    fontSize: 11,
    lineHeight: 16,
    fontFamily: Platform.OS === 'android' ? 'monospace' : undefined,
  },
  diagActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  diagBtn: {
    flex: 1,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#22272F',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  diagBtnPrimary: { backgroundColor: colors.accent },
  diagBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  ctrlBtn: { padding: 2 },
  timeText: { color: '#fff', fontSize: 11, fontVariant: ['tabular-nums'] },
  timeTotal: { color: 'rgba(255,255,255,0.6)' },
  barWrap: { flex: 1, height: 24, justifyContent: 'center' },
  barBg: {
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.3)',
    justifyContent: 'center',
  },
  barFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  barThumb: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.accent,
    marginLeft: -5,
  },
  barThumbActive: { width: 14, height: 14, borderRadius: 7, marginLeft: -7 },
});
