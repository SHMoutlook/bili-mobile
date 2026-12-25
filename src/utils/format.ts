export function formatCount(n: number | string | undefined | null): string {
  const num = Number(n);
  if (!num || !isFinite(num)) return '0';
  if (num >= 100000000) return trimZero(num / 100000000) + '亿';
  if (num >= 10000) return trimZero(num / 10000) + '万';
  return String(Math.round(num));
}

function trimZero(n: number): string {
  const s = n.toFixed(1);
  return s.endsWith('.0') ? s.slice(0, -2) : s;
}

export function formatDuration(d: number | string | undefined): string {
  if (d === undefined || d === null || d === '') return '';
  if (typeof d === 'string' && d.includes(':')) return d;
  const sec = Number(d);
  if (!isFinite(sec) || sec <= 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

export function timeAgo(unix?: number): string {
  if (!unix) return '';
  const diff = Math.max(0, Date.now() / 1000 - unix);
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}天前`;
  const d = new Date(unix * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDate(unix?: number): string {
  if (!unix) return '';
  const d = new Date(unix * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function stripHtml(s: string | undefined): string {
  if (!s) return '';
  return decodeHtml(s.replace(/<[^>]*>/g, ''));
}

export function decodeHtml(s: string | undefined): string {
  if (!s) return '';
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

export function normalizeImage(url: string | undefined, type: 'cover' | 'avatar' = 'cover'): string {
  if (!url) return '';
  let u = url;
  if (u.startsWith('//')) u = 'https:' + u;
  if (u.startsWith('http://')) u = u.replace('http://', 'https://');
  if (u.includes('@')) return u;
  return u + (type === 'cover' ? '@480w_270h_1c.webp' : '@96w_96h_1c.webp');
}
