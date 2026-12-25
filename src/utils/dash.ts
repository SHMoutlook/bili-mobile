import type { DashPlayInfo, DashTrack } from '../api/bilibili';

/** XML 文本转义：B 站直链带 & 参数，直接拼进 MPD 会破坏文档结构 */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 编码器优先级：AVC 兼容性最好，其次 HEVC，最后 AV1（部分设备解不了） */
const CODEC_RANK = [7, 12, 13];

function pickVideo(info: DashPlayInfo, qn: number): (DashTrack & { id: number }) | null {
  const candidates = info.videos.filter(
    (v) => v.id === qn && v.url && v.initRange && v.indexRange,
  );
  if (!candidates.length) return null;
  const rank = (c: number) => {
    const i = CODEC_RANK.indexOf(c);
    return i < 0 ? 99 : i;
  };
  return candidates
    .slice()
    .sort((a, b) => rank(a.codecid) - rank(b.codecid) || b.bandwidth - a.bandwidth)[0];
}

function pickAudio(info: DashPlayInfo): DashTrack | null {
  const candidates = info.audios.filter((a) => a.url && a.initRange && a.indexRange);
  if (!candidates.length) return null;
  // 优先 AAC-LC（mp4a.40.2），兼容性最好；同编码取带宽最高
  const rank = (a: DashTrack) => (a.codecs.startsWith('mp4a.40.2') ? 0 : 1);
  return candidates.slice().sort((a, b) => rank(a) - rank(b) || b.bandwidth - a.bandwidth)[0];
}

export interface ManifestResult {
  xml: string;
  width: number;
  height: number;
}

/**
 * 把 B 站 DASH 音视频分离流合成一份 isoff-on-demand 的 MPD。
 * 播放器（Android ExoPlayer）可直接读这份本地 MPD，再把子流请求发到 B 站 CDN。
 */
export function buildDashManifest(info: DashPlayInfo, qn: number): ManifestResult | null {
  const video = pickVideo(info, qn);
  const audio = pickAudio(info);
  if (!video || !audio) return null;

  const dur = Math.max(1, Math.round(info.duration));
  const minBuf = Math.max(1, Number(info.minBufferTime) || 1.5);
  const frameRate = video.frameRate || '';
  // 音频流 mimeType 有时是 video/mp4 之外的奇怪值，统一按音频容器写
  const audioMime = 'audio/mp4';

  const videoBase = [video.url, video.backupUrl]
    .filter(Boolean)
    .map((u) => `        <BaseURL>${esc(u)}</BaseURL>`)
    .join('\n');
  const audioBase = [audio.url, audio.backupUrl]
    .filter(Boolean)
    .map((u) => `        <BaseURL>${esc(u)}</BaseURL>`)
    .join('\n');

  const videoRep =
    `      <Representation id="${video.id}" bandwidth="${Math.round(video.bandwidth)}"` +
    ` codecs="${esc(video.codecs)}"` +
    (video.width ? ` width="${video.width}"` : '') +
    (video.height ? ` height="${video.height}"` : '') +
    (frameRate ? ` frameRate="${esc(frameRate)}"` : '') +
    '>\n' +
    `${videoBase}\n` +
    `        <SegmentBase indexRange="${esc(video.indexRange)}" indexRangeExact="true">\n` +
    `          <Initialization range="${esc(video.initRange)}"/>\n` +
    `        </SegmentBase>\n` +
    `      </Representation>`;

  const audioRep =
    `      <Representation id="audio" bandwidth="${Math.round(audio.bandwidth)}" codecs="${esc(audio.codecs)}">\n` +
    `${audioBase}\n` +
    `        <SegmentBase indexRange="${esc(audio.indexRange)}" indexRangeExact="true">\n` +
    `          <Initialization range="${esc(audio.initRange)}"/>\n` +
    `        </SegmentBase>\n` +
    `      </Representation>`;

  const xml =
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011"' +
    ' profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"' +
    ' type="static"' +
    ` mediaPresentationDuration="PT${dur}S"` +
    ` minBufferTime="PT${minBuf}S">\n` +
    '  <Period id="1">\n' +
    '    <AdaptationSet contentType="video" mimeType="video/mp4" segmentAlignment="true" startWithSAP="1">\n' +
    `${videoRep}\n` +
    '    </AdaptationSet>\n' +
    `    <AdaptationSet contentType="audio" mimeType="${audioMime}" segmentAlignment="true" startWithSAP="1">\n` +
    `${audioRep}\n` +
    '    </AdaptationSet>\n' +
    '  </Period>\n' +
    '</MPD>\n';

  return { xml, width: video.width, height: video.height };
}

/** 档位标签裁剪成短标签：'高清 1080P' → '1080P' */
export function shortQualityLabel(label: string): string {
  return label.match(/\d{3,4}P\+?/i)?.[0] ?? label;
}
