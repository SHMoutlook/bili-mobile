import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Image,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  Alert,
  Share,
  Modal,
  Animated,
  useWindowDimensions,
} from 'react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle, Path, Text as SvgText } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../../theme';
import {
  getVideoDetail,
  getComments,
  hasLikedVideo,
  hasFavouredVideo,
  likeVideo,
  coinVideo,
  addFavorite,
  getFavFolders,
  setFollow,
  isFollowing,
  currentUserId,
  getCollectionNext,
  DetailResult,
  Reply,
  TagItem,
  QualityOption,
} from '../../api/bilibili';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../../store/auth';
import { decodeHtml, formatCount, formatDate, timeAgo, stripHtml } from '../../utils/format';
import { getDownloadQualities, startDownload, useDownloads } from '../../utils/downloads';
import {
  clearProgress,
  getProgress,
  hydrateProgress,
  saveProgress,
} from '../../utils/progress';
import type { WatchProgress } from '../../utils/progress';
import VideoPlayer from '../../components/VideoPlayer';
import CommentItem from '../../components/CommentItem';
import { DanmakuLayer, useDanmaku } from '../../components/danmaku';
import type { DanmakuProgress } from '../../components/danmaku/types';

const AUTO_NEXT_KEY = 'bilimobile.autoNext';

function safeDecode(v: string): string {
  if (!v) return '';
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

export default function VideoDetailScreen() {
  const params = useLocalSearchParams<{
    bvid?: string;
    autonext?: string;
    collMid?: string;
    collKind?: string;
    collId?: string;
    collTitle?: string;
  }>();
  const first = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v) || '';
  const bvid = first(params.bvid);
  const collMid = Number(first(params.collMid) || 0);
  const collId = Number(first(params.collId) || 0);
  const collKind = first(params.collKind) === 'series' ? 'series' : 'season';
  const collTitle = safeDecode(first(params.collTitle));
  const cameFromAutoNext = first(params.autonext) === '1';
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { user } = useAuth();

  const [netDetail, setNetDetail] = useState<DetailResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [descOpen, setDescOpen] = useState(false);
  // 标题最多两行，超过两行才给「展开」；titleLines 用于判断是否需要展开按钮
  const [titleExpanded, setTitleExpanded] = useState(false);
  const [titleLines, setTitleLines] = useState(1);

  /* ---------- 继续观看 / 自动连播 ---------- */
  const [resumeAt, setResumeAt] = useState<{ cid: number; time: number } | null>(null);
  const [resumeTip, setResumeTip] = useState(false);
  const [autoNext, setAutoNext] = useState(true);
  /** 自动连播倒计时目标（null 表示没有待播） */
  const [nextTarget, setNextTarget] = useState<{ title: string; run: () => void } | null>(null);
  const [nextCount, setNextCount] = useState(3);

  const [liked, setLiked] = useState(false);
  const [likeCount, setLikeCount] = useState(0);
  const [favoured, setFavoured] = useState(false);
  const [coinGiven, setCoinGiven] = useState(false);
  const [coinCount, setCoinCount] = useState(0);
  const [following, setFollowing] = useState(false);

  const [comments, setComments] = useState<Reply[]>([]);
  const [commentTotal, setCommentTotal] = useState(0);
  const [commentSort, setCommentSort] = useState<2 | 3>(3);
  const [commentOffset, setCommentOffset] = useState('');
  const [commentLoading, setCommentLoading] = useState(false);
  const [commentHasMore, setCommentHasMore] = useState(false);

  const [favModal, setFavModal] = useState(false);
  const [folders, setFolders] = useState<{ id: number; title: string }[]>([]);

  /* ---------- 缓存下载：下载前先选清晰度 ---------- */
  const downloads = useDownloads();
  const [dlOpen, setDlOpen] = useState(false);
  const [dlLoading, setDlLoading] = useState(false);
  const [dlQualities, setDlQualities] = useState<QualityOption[]>([]);
  /* 已拉取过清晰度的 cid，切分P 后需要重新拉 */
  const dlCidRef = useRef(0);
  /* 本机是否缓存过这个视频（详情接口挂了也能播本地文件） */
  const offlineItem = useMemo(
    () => downloads.find((d) => d.bvid === bvid && d.state === 'done') ?? null,
    [downloads, bvid],
  );
  /* 离线降级：接口拿不到详情但本机有缓存时，用缓存元数据拼一份最小详情，
     继续复用同一个详情页（滚动、下拉、横屏全屏都由原逻辑负责，不再另起页面） */
  const offlineDetail = useMemo<DetailResult | null>(() => {
    if (!offlineItem) return null;
    return {
      view: {
        aid: offlineItem.aid,
        bvid: offlineItem.bvid,
        title: offlineItem.title,
        pic: offlineItem.cover,
        owner: { mid: 0, name: offlineItem.owner, face: '' },
        stat: { view: 0, danmaku: 0, reply: 0, favorite: 0, coin: 0, share: 0, like: 0 },
        duration: offlineItem.duration,
        pubdate: 0,
        desc: '',
        tname: '',
        pages: [
          { cid: offlineItem.cid, page: 1, part: offlineItem.title, duration: offlineItem.duration },
        ],
        videos: 1,
        ctime: 0,
      },
      tags: [],
      related: [],
    };
  }, [offlineItem]);
  const detail = netDetail ?? offlineDetail;
  const isOffline = !netDetail && !!offlineDetail;

  /* ---------- 弹幕：渲染层锚定屏幕坐标，播放器只负责开关和进度 ---------- */
  const [dmOn, setDmOn] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  /* ---------- 竖屏基准量 ----------
     转屏瞬间 JS 的 window 尺寸 / insets 会滞后一帧（退出全屏那一帧可能还是横屏值），
     直接拿它们算视频尺寸和位置，就会出现「视频仍按全屏大小绘制一帧」。
     这里只在竖屏时更新，作为竖屏布局唯一、稳定的尺寸/位置来源。 */
  const portraitWRef = useRef(width);
  const portraitHRef = useRef(height);
  const portraitTopRef = useRef(insets.top);
  if (width < height) {
    portraitWRef.current = width;
    portraitHRef.current = height;
    portraitTopRef.current = insets.top;
  }
  const portW = portraitWRef.current;
  const portH = portraitHRef.current;
  const portTop = portraitTopRef.current;

  /* ---------- 播放器尺寸：按真实比例，尽量吃满「视频底边 → UP 主行」以上的高度 ----------
     高度取「满宽所需高度」和「视频底边贴到信息区时的高度」中较小的一个：
     - 横屏 / 方形视频：满宽所需高度更小 → 开屏即满宽；
     - 竖屏 / 窄长视频：可用高度更小 → 高度顶满、宽度尽量接近屏宽，
       不再像原来那样一开屏就缩在 0.55 屏高里的一小块。 */
  const [videoRatio, setVideoRatio] = useState(16 / 9);
  const PIN_BOTTOM_MARGIN = 8; // 视频底边和标题之间留的空隙
  // 「视频底边 → UP 主行底边」的实际高度（标题行数、播放量行、UP 行都算在内），由布局测量回填
  const [headH, setHeadH] = useState(0);
  const reservedH = headH > 0 ? headH + PIN_BOTTOM_MARGIN + insets.bottom : portH * 0.2;
  const availableH = Math.max(0, portH - portTop - reservedH);
  const videoH = Math.min(portW / videoRatio, availableH);
  // 视频层严格按视频真实比例铺放：宽度由高度和比例反推，因此容器和画面永远同比例，
  // 不会出现「容器是全屏宽、画面只占中间一块」的容器黑底（那种黑底属于视频层，会挡住评论）。
  const videoW = videoH * videoRatio;

  /* ---------- 全屏隔离：全屏期间冻结页面位移，退出后还原进入前的滚动位置 ---------- */
  const [layoutFrozen, setLayoutFrozen] = useState(false);
  const restoreScrollRef = useRef<number | null>(null);

  /* ---------- 播放器随评论区滚动：竖屏视频开屏即极限位置 ---------- */
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollYRef = useRef(0);
  // 记录上一次用于初始定位的 pinY：视频比例或信息区高度变化后重新对齐一次
  const lastPinRef = useRef<number | null>(null);

  // 开屏位置：
  // - 竖屏 / 窄长视频（按比例铺放后仍填不满屏宽）：开屏就停在极限位置（scrollY = 0），
  //   此时视频底边紧贴信息区，UP 头像/名字/关注全部可见，往下已经没有可拉的空间；
  // - 横屏 / 方形视频（开屏即满宽）：停在顶部，下拉到极限时视频中线落在屏幕 40%。
  const PIN_CENTER_RATIO = 0.4;
  const isTallVideo = videoW < portW - 0.5;
  const pinY = isTallVideo
    ? 0
    : Math.max(0, portH * PIN_CENTER_RATIO - portTop - videoH / 2);
  const pinYRef = useRef(pinY);
  pinYRef.current = pinY;

  // 原生驱动的滚动位置：scrollY = pinY 时视频在顶部，scrollY = 0 时在下拉目标位置
  const scrollY = useRef(new Animated.Value(pinY)).current;
  // 全屏系数：1 = 竖屏原样，0 = 全屏时把位移压成 0（transform 结构保持不变，避免原生层残留旧位移）
  const fsShift = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.timing(fsShift, {
      toValue: layoutFrozen ? 0 : 1,
      duration: 0,
      useNativeDriver: true,
    }).start();
  }, [layoutFrozen, fsShift]);

  /* ---------- 顶边固定 + 评论区控制视频大小（两端夹紧） ----------
     下拉（y: pinY → 0）：先按比例放大，直到铺满屏宽，之后剩余下拉量才整体下移；
     上滑（y > pinY）：按比例缩小，到 MIN_VIDEO_H 后不再缩小（评论区继续正常滚动）。
     缩放围绕中心，外层补 translateY = (s-1)*h/2，保证顶边始终钉在 portTop。 */
  const MIN_VIDEO_H = 56;
  const scaleMax = Math.max(1, portW / (videoH * videoRatio)); // 铺满屏宽所需的缩放
  const scaleMin = Math.min(1, MIN_VIDEO_H / videoH); // 收起后的最小缩放
  const yFullWidth = pinY - videoH * (scaleMax - 1); // 满宽时的滚动位置（负值 = 拉到头也到不了）
  const yCollapsed = pinY + videoH * (1 - scaleMin); // 缩到最小时的滚动位置

  const scaleAt = (y: number) =>
    Math.min(scaleMax, Math.max(scaleMin, 1 + (pinY - y) / videoH));
  // 缩放补偿（顶边固定） + 满宽之后剩余的下拉量（整体下移）
  const shiftAt = (y: number) => (scaleAt(y) - 1) * videoH / 2 + Math.max(0, yFullWidth - y);
  // 弹幕层只跟随缩放，不跟随整体下移
  const dmShiftAt = (y: number) => (scaleAt(y) - 1) * videoH / 2;

  const points: number[] = [0];
  if (yFullWidth > 0 && yFullWidth < pinY) points.push(yFullWidth);
  if (pinY > points[points.length - 1]) points.push(pinY);
  if (yCollapsed > points[points.length - 1]) points.push(yCollapsed);

  const videoScale = scrollY.interpolate({
    inputRange: points,
    outputRange: points.map(scaleAt),
    extrapolate: 'clamp',
  });
  const videoShift = scrollY.interpolate({
    inputRange: points,
    outputRange: points.map(shiftAt),
    extrapolate: 'clamp',
  });
  const danmakuShift = scrollY.interpolate({
    inputRange: points,
    outputRange: points.map(dmShiftAt),
    extrapolate: 'clamp',
  });

  // 全屏时把缩放/位移都压回原样（1 / 0）
  const sceneScale = Animated.add(1, Animated.multiply(fsShift, Animated.add(videoScale, -1)));
  const sceneShiftY = Animated.multiply(videoShift, fsShift);
  const dmSceneShift = Animated.multiply(danmakuShift, fsShift);

  // 迷你播放条透明度：视频缩到最小的过程中渐入，全屏时压成 0
  const miniBarOpacity = Animated.multiply(
    scrollY.interpolate({
      inputRange: [pinY, yCollapsed],
      outputRange: [0, 1],
      extrapolate: 'clamp',
    }),
    fsShift,
  );

  // 缩到最小时的视频宽度（高度固定 MIN_VIDEO_H，宽度按比例推算）
  const MINI_BAR_MARGIN = 8; // 迷你条里视频距屏幕右缘的距离
  const miniVideoW = MIN_VIDEO_H * videoRatio;
  // 视频从居中滑到迷你条右侧所需的水平位移（缩放围绕中心，直接算中心点偏移即可）
  const miniTargetX = Math.max(0, portW / 2 - MINI_BAR_MARGIN - miniVideoW / 2);
  const miniShiftX = Animated.multiply(
    scrollY.interpolate({
      inputRange: [pinY, yCollapsed],
      outputRange: [0, miniTargetX],
      extrapolate: 'clamp',
    }),
    fsShift,
  );

  // 记录滚动采样，用于估算松手瞬间的速度（Android 的 endDrag 事件不带 velocity）
  const lastSampleRef = useRef({ y: 0, t: 0 });
  const dragVelRef = useRef(0);
  // 手指是否正按在列表上：吸附动画被触摸打断时会再触发一次 momentumEnd，
  // 此时若继续 scrollTo 就会和用户的手指打架（拉不动 + 无限循环），所以按着时禁止吸附
  const draggingRef = useRef(false);

  // 评论自动加载入口：ref 持有最新加载函数（onScroll 声明早于 loadComments，靠 ref 打通）
  const autoLoadRef = useRef<() => void>(() => {});

  const onScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: true,
        listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
          const ne = e.nativeEvent;
          const y = ne.contentOffset.y;
          scrollYRef.current = y;
          const t = Date.now();
          const dt = t - lastSampleRef.current.t;
          if (dt > 0 && dt < 120) dragVelRef.current = (y - lastSampleRef.current.y) / dt;
          lastSampleRef.current = { y, t };
          // 距底部 600px 内就开始预取下一页评论，做到无缝衔接
          if (y + ne.layoutMeasurement.height > ne.contentSize.height - 600) {
            autoLoadRef.current();
          }
        },
      }),
    [scrollY],
  );

  // 首次布局 / 视频比例或信息区高度变化后，把列表定位到开屏位置（竖屏视频即极限位置 0）
  const handleContentSizeChange = () => {
    if (lastPinRef.current === pinY) return;
    lastPinRef.current = pinY;
    // 同步动画值，避免 scrollTo 没有产生 onScroll 时视频层还停在旧的位移上（竖屏 184 → 0 这类跳变）
    scrollY.setValue(pinY);
    scrollYRef.current = pinY;
    scrollRef.current?.scrollTo({ y: pinY, animated: false });
  };

  // 松手时在「顶部 / 下拉极限」两个位置之间吸附：已经到两端就不动，停在中间则吸到最近的一端
  const settleScroll = () => {
    if (draggingRef.current) return; // 手指还按着（打断了上一次吸附动画），不能再发起吸附
    const y = scrollYRef.current;
    if (y <= 0 || y >= pinYRef.current) return;
    const target = y < pinYRef.current / 2 ? 0 : pinYRef.current;
    scrollRef.current?.scrollTo({ y: target, animated: true });
  };

  // 松手：有速度就让原生 fling 从松手速度开始自然减速（惯性决定能不能越过吸附阈值），
  // 惯性停下后在 onMomentumScrollEnd 里再吸附；慢速松手（速度≈0）则直接吸附
  const handleScrollEndDrag = () => {
    draggingRef.current = false;
    const idle = Date.now() - lastSampleRef.current.t;
    const speed = idle > 100 ? 0 : Math.abs(dragVelRef.current);
    if (speed > 0.4) return;
    settleScroll();
  };

  // 全屏切换：进入时记下滚动位置并冻结位移；播放器挂载时会回调一次 false，用 null 标记忽略
  const handleFullscreenChange = (fullscreen: boolean) => {
    if (fullscreen) {
      restoreScrollRef.current = scrollYRef.current;
      setIsFullscreen(true);
      setLayoutFrozen(true);
      return;
    }
    if (restoreScrollRef.current == null) return;
    const y = restoreScrollRef.current;
    setIsFullscreen(false);
    // 退出瞬间就切回详情页布局：横屏这一小段由系统转屏动画覆盖，
    // 不再保留「铺满」状态等到竖屏，否则会先出现一个竖屏全屏中间态再闪回
    setLayoutFrozen(false);
    scrollY.setValue(y);
  };

  // 转回竖屏后再把滚动位置对齐（绘制前执行），保证评论区/视频落在进入全屏前的位置
  useLayoutEffect(() => {
    if (isFullscreen) return;
    if (width >= height) return; // 还没转回竖屏
    const y = restoreScrollRef.current;
    if (y == null) return;
    restoreScrollRef.current = null;
    scrollY.setValue(y);
    scrollYRef.current = y;
    scrollRef.current?.scrollTo({ y, animated: false });
  }, [isFullscreen, width, height, scrollY]);

  const requireLogin = () => {
    if (user) return true;
    Alert.alert('需要登录', '登录后才能点赞、投币和收藏哦', [
      { text: '取消', style: 'cancel' },
      { text: '去登录', onPress: () => router.push('/login') },
    ]);
    return false;
  };

  // 评论自动加载的请求状态（aid/offset/sort/hasMore/busy），供滚动回调安全读取
  const commentReqRef = useRef({ aid: 0, offset: '', sort: 3 as 2 | 3, hasMore: false, busy: false });

  const loadComments = useCallback(
    async (aid: number, offset: string, sort: 2 | 3, replace: boolean) => {
      setCommentLoading(true);
      commentReqRef.current.busy = true;
      try {
        const res = await getComments(aid, offset, sort);
        setCommentTotal(res.total);
        setCommentOffset(res.nextOffset);
        setCommentHasMore(res.hasMore);
        // 同步给滚动自动加载用（ref 避免闭包拿到旧值）
        commentReqRef.current.aid = aid;
        commentReqRef.current.sort = sort;
        commentReqRef.current.offset = res.nextOffset;
        commentReqRef.current.hasMore = res.hasMore;
        setComments((prev) => {
          if (replace) return res.replies;
          const seen = new Set(prev.map((x) => x.rpid));
          return prev.concat(res.replies.filter((x) => !seen.has(x.rpid)));
        });
      } catch {
        if (replace) {
          setComments([]);
          setCommentHasMore(false);
          commentReqRef.current.hasMore = false;
        }
      } finally {
        setCommentLoading(false);
        commentReqRef.current.busy = false;
      }
    },
    [],
  );

  /** 滚动接近底部时自动加载下一页评论：用 ref 判断，滚动回调里不会有旧闭包问题 */
  autoLoadRef.current = () => {
    const r = commentReqRef.current;
    if (!r.aid || !r.hasMore || r.busy) return;
    loadComments(r.aid, r.offset, r.sort, false);
  };

  /** 已应用过续播的 bvid（同一视频重新 load 时不重复跳转） */
  const resumeDoneRef = useRef('');
  /** 当前 P 是否已播完：播完后停止写进度，避免把片尾位置写回「继续观看」 */
  const endedRef = useRef(false);

  const load = useCallback(async () => {
    if (!bvid) {
      setError('缺少视频 ID');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    setNetDetail(null);
    setPageIndex(0);
    setComments([]);
    setDescOpen(false);
    setCoinGiven(false);
    setCommentSort(3);
    setCommentOffset('');
    commentReqRef.current = { aid: 0, offset: '', sort: 3, hasMore: false, busy: false };
    setVideoRatio(16 / 9);
    setResumeAt(null);
    setResumeTip(false);
    setNextTarget(null);
    endedRef.current = false;
    try {
      const [d] = await Promise.all([getVideoDetail(bvid), hydrateProgress()]);
      // 续播：自动连播过来的新视频从头播；剩余不足 30 秒也不续播，
      // 否则 seek 到片尾会让 ExoPlayer 立刻进入 ENDED，被误判成「播放结束」而连播下一个。
      // 时长必须用「当前分P」的时长：多 P 视频的 view.duration 是所有 P 的总和。
      const prog = getProgress(bvid);
      const pageInfo = prog ? d.view.pages.find((p) => p.cid === prog.cid) : undefined;
      const pageDur = pageInfo?.duration || (prog && prog.cid === d.view.cid ? d.view.duration : 0);
      const resumeTime = prog && pageDur > 0 ? Math.min(prog.position, pageDur - 30) : 0;
      if (
        prog &&
        !cameFromAutoNext &&
        resumeDoneRef.current !== bvid &&
        pageDur > 0 &&
        prog.position > 10 &&
        pageDur - prog.position > 30 &&
        resumeTime > 0
      ) {
        resumeDoneRef.current = bvid;
        const idx = d.view.pages.findIndex((p) => p.cid === prog.cid);
        if (idx > 0) setPageIndex(idx);
        setResumeAt({ cid: prog.cid, time: resumeTime });
        setResumeTip(true);
      }
      setNetDetail(d);
      setLikeCount(d.view.stat.like);
      setCoinCount(d.view.stat.coin);
      setLiked(false);
      setFavoured(false);
      setFollowing(false);
      if (user) {
        hasLikedVideo(d.view.aid).then(setLiked).catch(() => {});
        hasFavouredVideo(d.view.aid).then(setFavoured).catch(() => {});
        isFollowing(d.view.owner.mid).then(setFollowing).catch(() => {});
      }
      loadComments(d.view.aid, '', 3, true);
    } catch (e: any) {
      setError(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [bvid, user, loadComments, cameFromAutoNext]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bvid]);

  /* 登录态晚于详情到达时，只补齐点赞/收藏/关注状态。
     不能把 user 加进上面的依赖：load() 会 setResumeAt(null)，
     而 resumeDoneRef 已记录过该 bvid，重载会导致续播被清掉、视频从 0 开始。 */
  useEffect(() => {
    if (!user || !netDetail) return;
    hasLikedVideo(netDetail.view.aid).then(setLiked).catch(() => {});
    hasFavouredVideo(netDetail.view.aid).then(setFavoured).catch(() => {});
    isFollowing(netDetail.view.owner.mid).then(setFollowing).catch(() => {});
  }, [user, netDetail]);

  const playerCid = useMemo(() => {
    if (!detail) return 0;
    return detail.view.pages[pageIndex]?.cid || detail.view.cid || 0;
  }, [detail, pageIndex]);

  const playerPage = useMemo(() => {
    if (!detail) return 1;
    return detail.view.pages[pageIndex]?.page || 1;
  }, [detail, pageIndex]);

  /* 当前分P是否已有本地缓存（决定按钮显示「缓存 / 已缓存」） */
  const cachedItem = useMemo(
    () => downloads.find((d) => d.bvid === bvid && d.cid === playerCid && d.state === 'done'),
    [downloads, bvid, playerCid],
  );

  /* 弹幕引擎：只吃 cid / 开关 / 轨道高度，与播放器实例解耦 */
  const danmaku = useDanmaku({
    cid: playerCid,
    enabled: dmOn,
    height: isFullscreen ? height : videoH,
  });

  /* ---------- 播放进度：每 5 秒落盘一次，切 P / 离开页面时补一次 ---------- */
  const lastProgRef = useRef<WatchProgress | null>(null);
  const lastSaveAtRef = useRef(0);
  // 稳定函数：只读取快照 ref，切 P / 离开页面时用它补一次落盘
  const persistProgress = useCallback(() => {
    // 本 P 已播完：不再写回片尾进度，否则「继续观看」里会留下一条到结尾的记录
    if (endedRef.current) return;
    const p = lastProgRef.current;
    if (!p || p.position <= 0) return;
    saveProgress({ ...p, updatedAt: Date.now() });
  }, []);
  useEffect(() => () => persistProgress(), [persistProgress, bvid, playerCid]);

  const handlePlayerProgress = (p: DanmakuProgress) => {
    danmaku.tick(p);
    if (!detail || !playerCid) return;
    // duration 还没读到（播放器刚挂载 / 刚 seek）时不记进度：
    // 此时 detail.view.duration 在多 P 视频里是所有 P 的总和，会把「剩余时长」算错
    if (!(p.duration > 0)) return;
    if (endedRef.current) {
      // 播完后取消连播又拖回去重看：恢复进度记录
      if (p.currentTime >= p.duration - 5) return;
      endedRef.current = false;
    }
    lastProgRef.current = {
      bvid: detail.view.bvid,
      cid: playerCid,
      aid: detail.view.aid,
      title: detail.view.title,
      cover: detail.view.pic,
      owner: detail.view.owner.name,
      position: Math.min(p.currentTime, p.duration),
      duration: p.duration,
      updatedAt: 0,
    };
    const now = Date.now();
    if (now - lastSaveAtRef.current > 5000) {
      lastSaveAtRef.current = now;
      persistProgress();
    }
  };

  /* ---------- 自动连播：下一P → 合集下一集 → 相关推荐第一条 ---------- */
  const toggleAutoNext = () => {
    setAutoNext((v) => {
      const next = !v;
      AsyncStorage.setItem(AUTO_NEXT_KEY, next ? '1' : '0').catch(() => {});
      return next;
    });
  };

  const goNextVideo = (nextBvid: string) => {
    const p: Record<string, string> = { bvid: nextBvid, autonext: '1' };
    if (collMid > 0 && collId > 0) {
      p.collMid = String(collMid);
      p.collKind = collKind;
      p.collId = String(collId);
      if (collTitle) p.collTitle = encodeURIComponent(collTitle);
    }
    router.replace({ pathname: '/video/[bvid]', params: p });
  };

  const handleEnded = () => {
    if (!autoNext || nextTarget || !detail) return;
    // 播完就停写进度，避免片尾位置被写回「继续观看」
    endedRef.current = true;
    clearProgress(bvid);
    const list = detail.view.pages;
    if (pageIndex < list.length - 1) {
      const next = list[pageIndex + 1];
      setNextTarget({
        title: `P${next.page} ${next.part}`,
        run: () => {
          // 切到下一 P 后重新开始记录新 P 的进度
          endedRef.current = false;
          setPageIndex(pageIndex + 1);
        },
      });
      return;
    }
    void (async () => {
      if (collMid > 0 && collId > 0) {
        try {
          const next = await getCollectionNext(collMid, collKind, collId, bvid);
          if (next) {
            setNextTarget({ title: next.title, run: () => goNextVideo(next.bvid) });
            return;
          }
        } catch {
          // 合集接口失败就继续尝试相关推荐
        }
      }
      const rec = detail?.related?.[0];
      if (rec) {
        setNextTarget({ title: rec.title, run: () => goNextVideo(rec.bvid) });
      }
    })();
  };

  /* 倒计时：3 秒后自动播放，可取消 */
  useEffect(() => {
    if (!nextTarget) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNextCount(3);
    let n = 3;
    const timer = setInterval(() => {
      n -= 1;
      setNextCount(n);
      if (n <= 0) {
        clearInterval(timer);
        setNextTarget(null);
        nextTarget.run();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [nextTarget]);

  /* 续播提示 3 秒后自动消失 */
  useEffect(() => {
    if (!resumeTip) return;
    const t = setTimeout(() => setResumeTip(false), 3000);
    return () => clearTimeout(t);
  }, [resumeTip]);

  /* 自动连播偏好 */
  useEffect(() => {
    AsyncStorage.getItem(AUTO_NEXT_KEY)
      .then((v) => {
        if (v !== null) setAutoNext(v === '1');
      })
      .catch(() => {});
  }, []);

  const onLike = async () => {
    if (!requireLogin() || !detail) return;
    try {
      await likeVideo(detail.view.aid, !liked);
      setLiked(!liked);
      setLikeCount((c) => Math.max(0, c + (liked ? -1 : 1)));
    } catch (e: any) {
      Alert.alert('点赞失败', e?.message || '请稍后再试');
    }
  };

  const onCoin = async () => {
    if (!requireLogin() || !detail) return;
    if (coinGiven) {
      Alert.alert('提示', '已经投过币啦');
      return;
    }
    try {
      await coinVideo(detail.view.aid, 1);
      setCoinGiven(true);
      setCoinCount((c) => c + 1);
      Alert.alert('投币成功', '感谢 UP 主带来的精彩内容');
    } catch (e: any) {
      if (e?.code === -211) {
        setCoinGiven(true);
        Alert.alert('提示', '你已经为这个视频投过币了');
      } else {
        Alert.alert('投币失败', e?.message || '请稍后再试');
      }
    }
  };

  const onFav = async () => {
    if (!requireLogin() || !detail) return;
    if (favoured) {
      Alert.alert('提示', '该视频已在你的收藏夹中');
      return;
    }
    try {
      const list = await getFavFolders(currentUserId());
      if (!list.length) {
        Alert.alert('没有收藏夹', '请先到哔哩哔哩 App 创建一个收藏夹');
        return;
      }
      setFolders(list);
      setFavModal(true);
    } catch (e: any) {
      Alert.alert('获取收藏夹失败', e?.message || '请稍后再试');
    }
  };

  const pickFolder = async (folderId: number) => {
    if (!detail) return;
    setFavModal(false);
    try {
      await addFavorite(detail.view.aid, folderId);
      setFavoured(true);
      Alert.alert('收藏成功', '已添加到收藏夹');
    } catch (e: any) {
      Alert.alert('收藏失败', e?.message || '请稍后再试');
    }
  };

  const onShare = () => {
    if (!detail) return;
    Share.share({
      message: `${detail.view.title}\nhttps://www.bilibili.com/video/${detail.view.bvid}`,
    }).catch(() => {});
  };

  /* 打开缓存面板：清晰度列表按 DASH 信息生成，1080P 档位先占位（下载实现待补） */
  const onDownload = async () => {
    if (!detail || !playerCid) return;
    setDlOpen(true);
    if (dlQualities.length && dlCidRef.current === playerCid) return;
    dlCidRef.current = playerCid;
    setDlLoading(true);
    try {
      setDlQualities(await getDownloadQualities(detail.view.bvid, playerCid));
    } catch {
      setDlQualities([]);
    } finally {
      setDlLoading(false);
    }
  };

  const onPickDownloadQuality = async (q: QualityOption) => {
    if (!detail || !playerCid) return;
    setDlOpen(false);
    // DASH 档位（1080P 及以上）是音视频分离流，下载实现跟 1080P 功能一起补
    if (q.dash) {
      Alert.alert('暂不支持', '该清晰度是音视频分离流，等 1080P 功能上线后一起开放');
      return;
    }
    try {
      await startDownload(
        {
          bvid: detail.view.bvid,
          cid: playerCid,
          aid: detail.view.aid,
          title: detail.view.title,
          cover: detail.view.pic,
          owner: detail.view.owner.name,
          duration: detail.view.duration,
        },
        q,
      );
      Alert.alert('已加入缓存', `${q.label} 正在缓存中，可在「我的 → 缓存」查看进度`);
    } catch (e: any) {
      Alert.alert('无法缓存', e?.message || '请稍后再试');
    }
  };

  const onFollow = async () => {
    if (!requireLogin() || !detail) return;
    try {
      await setFollow(detail.view.owner.mid, !following);
      setFollowing(!following);
    } catch (e: any) {
      Alert.alert('操作失败', e?.message || '请稍后再试');
    }
  };

  if (loading && !detail) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
      </View>
    );
  }

  if (!detail) {
    return (
      <View style={styles.center}>
        <Ionicons name="alert-circle-outline" size={54} color={colors.faint} />
        <Text style={styles.errorText}>{error || '视频不存在或已被删除'}</Text>
        <Pressable style={styles.backBtnWide} onPress={() => router.back()}>
          <Text style={styles.backBtnWideText}>返回</Text>
        </Pressable>
      </View>
    );
  }

  const view = detail.view;
  const tags: TagItem[] = detail.tags;
  const pages = view.pages || [];

  return (
    <View style={styles.root}>
      {/* 列表铺满状态栏以下整屏：视频层盖在上面，收缩时评论区可以自然上移填满 */}
      <Animated.ScrollView
        ref={scrollRef}
        style={{ position: 'absolute', top: portTop, left: 0, right: 0, bottom: 0 }}
        contentContainerStyle={{
          paddingBottom: 40,
          // 保证内容足够长，能滚到“视频回顶部”的位置
          minHeight: portH - portTop + pinY,
        }}
        scrollEventThrottle={16}
        onScroll={onScroll}
        onContentSizeChange={handleContentSizeChange}
        onScrollEndDrag={handleScrollEndDrag}
        onScrollBeginDrag={() => {
          draggingRef.current = true;
        }}
        onMomentumScrollEnd={settleScroll}
      >
        {/* 隐藏副本：只为测量标题真实行数（截断后拿不到真实行数），不参与布局 */}
        <Text
          style={[styles.title, styles.titleMeasure, { width: portW - 32 }]}
          pointerEvents="none"
          onTextLayout={(e) => {
            const n = Math.max(1, e.nativeEvent.lines.length);
            setTitleLines((prev) => (prev !== n ? n : prev));
          }}
        >
          {view.title}
        </Text>

        {/* 顶部留白：视频区高度 + 下拉量，保证评论正好接在视频下沿 */}
        <View style={{ height: videoH + pinY }} />
        <View style={styles.infoBlock}>
          <Text style={styles.title} numberOfLines={titleExpanded ? undefined : 2}>
            {view.title}
          </Text>
          {titleLines > 2 && (
            <Pressable onPress={() => setTitleExpanded((v) => !v)} hitSlop={8}>
              <Text style={styles.titleToggle}>{titleExpanded ? '收起' : '展开'}</Text>
            </Pressable>
          )}

          {isOffline ? (
            <View style={styles.offlineChip}>
              <Ionicons name="cloud-offline-outline" size={12} color={colors.accent} />
              <Text style={styles.offlineChipText}>离线播放 · 本地缓存，弹幕与评论暂不可用</Text>
            </View>
          ) : (
            <View style={styles.metaRow}>
              <Ionicons name="play-circle-outline" size={13} color={colors.faint} />
              <Text style={styles.metaText}>{formatCount(view.stat.view)} 播放</Text>
              <Text style={styles.metaDot}>·</Text>
              <Text style={styles.metaText}>{formatCount(view.stat.danmaku)} 弹幕</Text>
              <Text style={styles.metaDot}>·</Text>
              <Text style={styles.metaText}>{formatDate(view.pubdate)}</Text>
              {!!view.tname && (
                <>
                  <Text style={styles.metaDot}>·</Text>
                  <Text style={styles.metaText}>{view.tname}</Text>
                </>
              )}
            </View>
          )}

          <View
            style={styles.upRow}
            onLayout={(e) => {
              // y 相对 infoBlock（infoBlock 顶部正好是视频底边），y + height 就是从视频底边到 UP 行底边的距离
              const h = e.nativeEvent.layout.y + e.nativeEvent.layout.height;
              setHeadH((prev) => (Math.abs(prev - h) > 0.5 ? h : prev));
            }}
          >
            <Pressable
              style={styles.upMain}
              onPress={() => {
                if (view.owner.mid > 0) router.push(`/space/${view.owner.mid}`);
              }}
              disabled={view.owner.mid <= 0}
            >
              <Image source={{ uri: view.owner.face }} style={styles.upAvatar} />
              <View style={{ flex: 1 }}>
                <Text style={styles.upName} numberOfLines={1}>
                  {view.owner.name}
                </Text>
                <Text style={styles.upMeta}>UP主</Text>
              </View>
            </Pressable>
            <Pressable
              style={[styles.followBtn, following && styles.followBtnActive]}
              onPress={onFollow}
            >
              <Ionicons
                name={following ? 'checkmark' : 'add'}
                size={14}
                color={following ? colors.faint : colors.accent}
              />
              <Text style={[styles.followText, following && { color: colors.faint }]}>
                {following ? '已关注' : '关注'}
              </Text>
            </Pressable>
          </View>

          {pages.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.pagesScroll}
              contentContainerStyle={{ gap: 8 }}
            >
              {pages.map((p, idx) => (
                <Pressable
                  key={p.cid}
                  style={[styles.pageChip, idx === pageIndex && styles.pageChipActive]}
                  onPress={() => setPageIndex(idx)}
                >
                  <Text
                    style={[styles.pageText, idx === pageIndex && styles.pageTextActive]}
                    numberOfLines={1}
                  >
                    P{p.page} {p.part}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          <Pressable onPress={() => setDescOpen(!descOpen)} style={styles.descWrap}>
            <Text style={styles.desc} numberOfLines={descOpen ? undefined : 2}>
              {stripHtml(view.desc)}
            </Text>
            <Text style={styles.descToggle}>{descOpen ? '收起' : '展开更多'}</Text>
          </Pressable>

          {tags.length > 0 && (
            <View style={styles.tags}>
              {tags.slice(0, 10).map((t) => (
                <View key={t.tag_id} style={styles.tag}>
                  <Text style={styles.tagText}>#{t.tag_name}</Text>
                </View>
              ))}
            </View>
          )}
        </View>

        <View style={styles.actions}>
          <ActionButton
            type="like"
            label={formatCount(likeCount)}
            active={liked}
            onPress={onLike}
          />
          <ActionButton
            type="coin"
            label={formatCount(coinCount)}
            active={coinGiven}
            onPress={onCoin}
          />
          <ActionButton
            type="fav"
            label={favoured ? '已收藏' : '收藏'}
            active={favoured}
            onPress={onFav}
          />
          <ActionButton type="share" label="分享" onPress={onShare} />
          <ActionButton
            type="download"
            label={cachedItem ? '已缓存' : '缓存'}
            active={!!cachedItem}
            onPress={onDownload}
          />
        </View>

        <View style={styles.section}>
          <View style={styles.commentHeader}>
            <Text style={styles.sectionTitle}>评论 {formatCount(commentTotal)}</Text>
            <View style={styles.sortTabs}>
              <Pressable
                style={[styles.sortTab, commentSort === 3 && styles.sortTabActive]}
                onPress={() => {
                  if (commentSort === 3 || !detail) return;
                  setCommentSort(3);
                  loadComments(view.aid, '', 3, true);
                }}
              >
                <Text style={[styles.sortText, commentSort === 3 && styles.sortTextActive]}>最热</Text>
              </Pressable>
              <Pressable
                style={[styles.sortTab, commentSort === 2 && styles.sortTabActive]}
                onPress={() => {
                  if (commentSort === 2 || !detail) return;
                  setCommentSort(2);
                  loadComments(view.aid, '', 2, true);
                }}
              >
                <Text style={[styles.sortText, commentSort === 2 && styles.sortTextActive]}>最新</Text>
              </Pressable>
            </View>
          </View>

          {commentLoading && comments.length === 0 && (
            <ActivityIndicator style={{ marginTop: 20 }} color={colors.accent} />
          )}

          {!commentLoading && comments.length === 0 && (
            <Text style={styles.noComment}>暂无评论，快来抢沙发吧～</Text>
          )}

          {comments.map((r) => (
            <CommentItem
              key={r.rpid}
              reply={r}
              onPressReplies={() =>
                router.push(`/video/replies?aid=${view.aid}&rpid=${r.rpid}&count=${r.rcount}`)
              }
            />
          ))}

          {/* 底部常驻加载区：滚动接近底部时自动加载（见 onScroll），这个按钮只兜底 */}
          {commentHasMore && (
            <Pressable
              style={styles.loadMoreComments}
              onPress={() => loadComments(view.aid, commentOffset, commentSort, false)}
            >
              {commentLoading ? (
                <ActivityIndicator size="small" color={colors.accent} />
              ) : (
                <Text style={styles.loadMoreText}>加载更多评论</Text>
              )}
            </Pressable>
          )}
        </View>
      </Animated.ScrollView>

      {/* 视频层：外层负责位移，内层负责缩放（缩放围绕中心，外层已补半个高度差保证顶边固定） */}
      <Animated.View
        style={
          layoutFrozen
            ? {
                // 全屏：铺满父级（不依赖 window 尺寸），位移与缩放都被压回 0/1
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 10,
                elevation: 9,
                // 放大时视频会超出这个盒子，必须允许溢出
                overflow: 'visible',
                transform: [{ translateY: sceneShiftY }, { translateX: miniShiftX }],
              }
            : {
                position: 'absolute',
                top: portTop,
                // 视频层尺寸跟随视频真实画面，居中摆放；竖屏视频两侧不再被视频层的黑底占据
                left: (portW - videoW) / 2,
                width: videoW,
                height: videoH,
                zIndex: 10,
                elevation: 9,
                // 放大时视频会超出这个盒子，必须允许溢出
                overflow: 'visible',
                transform: [{ translateY: sceneShiftY }, { translateX: miniShiftX }],
              }
        }
      >
        <Animated.View
          style={{ flex: 1, backgroundColor: '#000', transform: [{ scale: sceneScale }] }}
        >
          {!!playerCid && (
            <VideoPlayer
              key={`${view.bvid}-${playerCid}`}
              bvid={view.bvid}
              aid={view.aid}
              cid={playerCid}
              page={playerPage}
              danmakuEnabled={dmOn}
              onToggleDanmaku={() => setDmOn((v) => !v)}
              onProgress={handlePlayerProgress}
              onFullscreenChange={handleFullscreenChange}
              onVideoSize={(s) => setVideoRatio(s.width / s.height)}
              startTime={resumeAt && resumeAt.cid === playerCid ? resumeAt.time : 0}
              onEnded={handleEnded}
              autoNext={autoNext}
              onToggleAutoNext={toggleAutoNext}
              localSource={
                cachedItem
                  ? { uri: cachedItem.fileUri, qn: cachedItem.qn, label: cachedItem.qualityLabel }
                  : null
              }
            />
          )}
        </Animated.View>
      </Animated.View>

      {/* 迷你播放条：视频缩到最小值时全宽盖住两侧露出的评论，左侧显示标题，不拦截触摸 */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.miniBar,
          { top: portTop, height: MIN_VIDEO_H, opacity: miniBarOpacity },
        ]}
      >
        <Text
          style={[styles.miniBarTitle, { marginRight: miniVideoW + MINI_BAR_MARGIN + 12 }]}
          numberOfLines={2}
        >
          {view.title}
        </Text>
      </Animated.View>

      {/* 弹幕层：锚定屏幕顶部，跟随视频缩放但不跟随下拉位移；全屏时铺满整屏 */}
      <Animated.View
        pointerEvents="none"
        style={
          layoutFrozen
            ? {
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 20,
                transform: [{ translateY: dmSceneShift }, { translateX: miniShiftX }],
              }
            : {
                position: 'absolute',
                top: portTop,
                // 弹幕轨道和视频画面同宽同位置，竖屏视频的弹幕不会飞到两侧评论区上方
                left: (portW - videoW) / 2,
                width: videoW,
                height: videoH,
                zIndex: 20,
                overflow: 'visible',
                transform: [{ translateY: dmSceneShift }, { translateX: miniShiftX }],
              }
        }
      >
        <Animated.View style={{ flex: 1, transform: [{ scale: sceneScale }] }}>
          <DanmakuLayer
            items={danmaku.scrollDms}
            statics={danmaku.staticDms}
            width={layoutFrozen ? width : videoW}
            onMounted={danmaku.onScrollDmMounted}
            style={{ top: 0, bottom: 0 }}
          />
        </Animated.View>
      </Animated.View>

      {/* 返回箭头：无底圆圈，仅靠阴影在浅色画面上保持可见 */}
      <Pressable
        style={[styles.backOverlay, { top: insets.top + 8 }]}
        onPress={() => router.back()}
        hitSlop={8}
      >
        <Ionicons
          name="chevron-back"
          size={26}
          color="#fff"
          style={styles.backIcon}
        />
      </Pressable>

      {/* 续播提示 */}
      {resumeTip && (
        <View style={[styles.resumeTip, { top: insets.top + 48 }]} pointerEvents="none">
          <Ionicons name="play-circle-outline" size={13} color="#fff" />
          <Text style={styles.resumeTipText}>已为你续播</Text>
        </View>
      )}

      {/* 自动连播倒计时 */}
      {nextTarget && (
        <View style={[styles.nextCard, { bottom: insets.bottom + 16 }]}>
          <View style={styles.nextInfo}>
            <Text style={styles.nextLabel}>即将连播 · {nextCount}s</Text>
            <Text style={styles.nextTitle} numberOfLines={1}>
              {nextTarget.title}
            </Text>
          </View>
          <Pressable style={styles.nextCancel} onPress={() => setNextTarget(null)} hitSlop={8}>
            <Text style={styles.nextCancelText}>取消</Text>
          </Pressable>
        </View>
      )}

      <Modal
        visible={favModal}
        transparent
        animationType="fade"
        onRequestClose={() => setFavModal(false)}
      >
        <Pressable style={styles.modalMask} onPress={() => setFavModal(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>选择收藏夹</Text>
            <ScrollView style={{ maxHeight: 320 }}>
              {folders.map((f) => (
                <Pressable key={f.id} style={styles.folderItem} onPress={() => pickFolder(f.id)}>
                  <Ionicons name="folder-outline" size={18} color={colors.accent} />
                  <Text style={styles.folderText} numberOfLines={1}>
                    {f.title}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* 缓存清晰度选择：DASH 档位（1080P 及以上）先列出但不允许选 */}
      <Modal
        visible={dlOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setDlOpen(false)}
      >
        <Pressable style={styles.modalMask} onPress={() => setDlOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>选择缓存清晰度</Text>
            {dlLoading ? (
              <ActivityIndicator style={{ marginVertical: 18 }} color={colors.accent} />
            ) : (
              <ScrollView style={{ maxHeight: 320 }}>
                {dlQualities.map((q) => {
                  const pending = q.dash;
                  return (
                    <Pressable
                      key={q.qn}
                      style={styles.folderItem}
                      onPress={() => onPickDownloadQuality(q)}
                    >
                      <Ionicons
                        name={pending ? 'lock-closed-outline' : 'download-outline'}
                        size={18}
                        color={pending ? colors.faint : colors.accent}
                      />
                      <Text
                        style={[styles.folderText, pending && { color: colors.faint }]}
                        numberOfLines={1}
                      >
                        {q.label}
                      </Text>
                      {pending ? <Text style={styles.qualityTag}>待开放</Text> : null}
                    </Pressable>
                  );
                })}
                {dlQualities.length === 0 && (
                  <Text style={styles.qualityEmpty}>没有可用的清晰度</Text>
                )}
              </ScrollView>
            )}
            <Text style={styles.modalHint}>缓存文件保存在应用内，不会写入相册</Text>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

/* B 站风格操作图标：点赞=竖大拇指、投币=圆圈内「币」字、收藏=五角星，
   未激活为描边，激活后填充主题粉；分享保持 Ionicons 原样 */
function ActionIcon({
  type,
  active,
}: {
  type: 'like' | 'coin' | 'fav' | 'share' | 'download';
  active?: boolean;
}) {
  const color = active ? colors.accent : colors.text;
  if (type === 'share') {
    return <Ionicons name="share-social-outline" size={24} color={color} />;
  }
  if (type === 'download') {
    return <Ionicons name="cloud-download-outline" size={24} color={color} />;
  }
  if (type === 'coin') {
    return (
      <Svg width={24} height={24} viewBox="0 0 24 24">
        <Circle
          cx={12}
          cy={12}
          r={8.6}
          stroke={color}
          strokeWidth={1.6}
          fill={active ? colors.accent : 'none'}
        />
        <SvgText
          x={12}
          y={12.5}
          fontSize={9.5}
          fontWeight="600"
          fill={active ? '#fff' : color}
          textAnchor="middle"
          alignmentBaseline="central"
        >
          币
        </SvgText>
      </Svg>
    );
  }
  const d =
    type === 'like'
      ? 'M2 21h4V9H2v12zM23 10c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z'
      : 'M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27z';
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24">
      <Path
        d={d}
        fill={active ? colors.accent : 'none'}
        stroke={color}
        strokeWidth={1.6}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function ActionButton({
  type,
  label,
  active,
  onPress,
}: {
  type: 'like' | 'coin' | 'fav' | 'share' | 'download';
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.actionBtn} onPress={onPress}>
      <ActionIcon type={type} active={active} />
      <Text style={[styles.actionLabel, active && { color: colors.accent }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  errorText: { color: colors.sub, fontSize: 14, marginTop: 12, textAlign: 'center' },
  /* 离线播放提示（详情接口不可用、只播本地缓存时） */
  offlineChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 8,
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    backgroundColor: colors.card,
  },
  offlineChipText: { color: colors.accent, fontSize: 11 },
  backBtnWide: {
    marginTop: 20,
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 18,
    backgroundColor: colors.card,
  },
  backBtnWideText: { color: colors.text, fontSize: 13 },
  infoBlock: { paddingHorizontal: 16, paddingTop: 12 },
  title: { color: colors.text, fontSize: 17, fontWeight: '700', lineHeight: 24 },
  // 隐藏测量副本：放在内容区上方之外，只用于 onTextLayout 统计真实行数
  titleMeasure: { position: 'absolute', left: 16, top: -9999, opacity: 0 },
  titleToggle: { color: colors.accent, fontSize: 12, marginTop: 6 },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginTop: 10,
    gap: 4,
  },
  metaText: { color: colors.faint, fontSize: 11 },
  metaDot: { color: colors.faint, fontSize: 11, marginHorizontal: 2 },
  upRow: { flexDirection: 'row', alignItems: 'center', marginTop: 14 },
  upMain: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  upAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.cardAlt },
  upName: { color: colors.text, fontSize: 14, fontWeight: '600', marginLeft: 10 },
  upMeta: { color: colors.faint, fontSize: 10, marginLeft: 10, marginTop: 2 },
  followBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 15,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  followBtnActive: { borderColor: colors.border },
  followText: { color: colors.accent, fontSize: 12 },
  pagesScroll: { marginTop: 14 },
  pageChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.card,
    maxWidth: 200,
  },
  pageChipActive: { backgroundColor: colors.accent },
  pageText: { color: colors.sub, fontSize: 12 },
  pageTextActive: { color: '#fff', fontWeight: '600' },
  descWrap: {
    marginTop: 14,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    padding: 12,
  },
  desc: { color: colors.sub, fontSize: 12, lineHeight: 19 },
  descToggle: { color: colors.blue, fontSize: 11, marginTop: 6 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  tag: {
    backgroundColor: colors.card,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  tagText: { color: colors.sub, fontSize: 11 },
  actions: {
    flexDirection: 'row',
    marginTop: 18,
    marginHorizontal: 16,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingVertical: 10,
  },
  actionBtn: { flex: 1, alignItems: 'center', gap: 4 },
  actionLabel: { color: colors.text, fontSize: 11 },
  section: { marginTop: 24 },
  sectionTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  commentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 16,
  },
  sortTabs: { flexDirection: 'row', gap: 6 },
  sortTab: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: colors.card,
  },
  sortTabActive: { backgroundColor: colors.cardAlt },
  sortText: { color: colors.faint, fontSize: 11 },
  sortTextActive: { color: colors.text, fontWeight: '600' },
  comment: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  commentAvatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.cardAlt },
  commentBody: { flex: 1, marginLeft: 10 },
  commentNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  commentName: { color: colors.sub, fontSize: 12, maxWidth: '70%' },
  levelTag: { backgroundColor: colors.cardAlt, borderRadius: 3, paddingHorizontal: 4 },
  levelTagText: { color: colors.faint, fontSize: 9 },
  commentText: { color: colors.text, fontSize: 13, lineHeight: 20, marginTop: 6 },
  commentMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginTop: 8,
  },
  commentTime: { color: colors.faint, fontSize: 10, marginTop: 2 },
  commentLike: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  commentLikeText: { color: colors.faint, fontSize: 10 },
  subComment: {
    flexDirection: 'row',
    marginTop: 12,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    padding: 10,
  },
  subAvatar: { width: 24, height: 24, borderRadius: 12, marginRight: 8, backgroundColor: colors.cardAlt },
  subName: { color: colors.sub, fontSize: 11 },
  subText: { color: colors.text, fontSize: 12, lineHeight: 18, marginTop: 3 },
  moreReplies: { color: colors.blue, fontSize: 11, marginTop: 8 },
  noComment: { color: colors.faint, fontSize: 12, textAlign: 'center', paddingVertical: 24 },
  loadMoreComments: {
    marginHorizontal: 16,
    marginTop: 16,
    paddingVertical: 12,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    alignItems: 'center',
  },
  loadMoreText: { color: colors.sub, fontSize: 13 },
  // 迷你播放条：全宽遮挡条，层级低于视频层（10）高于评论滚动区；
  // 左侧留出返回箭头的位置（箭头 left:12 宽 34，留白到 54）
  miniBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 54,
    paddingRight: 12,
    // 介于纯黑底色和 card 深灰之间、偏黑，让迷你条和页面底色拉开一点层级又不突兀
    backgroundColor: '#0A0C0F',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    zIndex: 8,
    elevation: 8,
  },
  miniBarTitle: { color: colors.text, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  backOverlay: {
    position: 'absolute',
    left: 12,
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 30,
  },
  backIcon: {
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  resumeTip: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.68)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    zIndex: 30,
  },
  resumeTipText: { color: '#fff', fontSize: 11 },
  nextCard: {
    position: 'absolute',
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(20,22,26,0.96)',
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    zIndex: 30,
    elevation: 12,
  },
  nextInfo: { flex: 1, gap: 2 },
  nextLabel: { color: colors.accent, fontSize: 10, fontWeight: '600' },
  nextTitle: { color: colors.text, fontSize: 12 },
  nextCancel: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: colors.cardAlt,
  },
  nextCancelText: { color: colors.sub, fontSize: 11 },
  modalMask: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  modalCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 16,
  },
  modalTitle: { color: colors.text, fontSize: 15, fontWeight: '700', marginBottom: 10 },
  folderItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  folderText: { color: colors.text, fontSize: 13, flex: 1 },
  qualityTag: {
    color: colors.faint,
    fontSize: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  qualityEmpty: { color: colors.faint, fontSize: 12, textAlign: 'center', paddingVertical: 18 },
  modalHint: { color: colors.faint, fontSize: 11, marginTop: 10, textAlign: 'center' },
});
