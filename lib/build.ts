export type Kind = 'video' | 'audio' | 'image';
export type Op = 'convert' | 'audio' | 'thumb' | 'gif' | 'compress' | 'resize' | 'trim' | 'filters' | 'replace' | 'meta' | 'custom';
export interface Fmt { kind: Kind; v?: string; a?: string; need: string[] }
const F = (kind: Kind, v?: string, a?: string): Fmt => ({ kind, v, a, need: [v, a].filter(Boolean) as string[] });

/** Output formats. `need` lists encoders; the UI only offers formats whose encoders exist in the loaded build. */
export const FORMATS: Record<string, Fmt> = {
  mp4: F('video', 'libx264', 'aac'), mkv: F('video', 'libx264', 'aac'), mov: F('video', 'libx264', 'aac'),
  webm: F('video', 'libvpx-vp9', 'libopus'), gif: F('video', 'gif'),
  mp3: F('audio', undefined, 'libmp3lame'), m4a: F('audio', undefined, 'aac'), ogg: F('audio', undefined, 'libvorbis'),
  opus: F('audio', undefined, 'libopus'), flac: F('audio', undefined, 'flac'), wav: F('audio', undefined, 'pcm_s16le'),
  png: F('image', 'png'), jpg: F('image', 'mjpeg'), webp: F('image', 'libwebp'), bmp: F('image', 'bmp'),
};

export interface S {
  op: Op; fmt: string; crf: number; preset: string; abr: number; q: number;
  w: string; h: string; fps: string; start: string; end: string; copy: boolean; targetMb: string; custom: string;
  bright: number; contrast: number; sat: number; gamma: number; blur: number; gray: boolean; rot: string; flipH: boolean; flipV: boolean;
  cw: string; ch: string; cx: string; cy: string; speed: number; vol: number; vfx: string; strip: boolean; title: string; artist: string; comment: string;
}
export const FILTER_RESET = { bright: 0, contrast: 1, sat: 1, gamma: 1, blur: 0, gray: false, rot: '0', flipH: false, flipV: false, cw: '', ch: '', cx: '', cy: '', speed: 1, vol: 1, vfx: '' };
export const DEF: S = { op: 'convert', fmt: 'mp4', crf: 23, preset: 'medium', abr: 128, q: 80, w: '', h: '', fps: '', start: '', end: '', copy: false, targetMb: '', custom: '', ...FILTER_RESET, strip: false, title: '', artist: '', comment: '' };

export const sec = (t: string) => t.split(':').reduce((x, p) => x * 60 + parseFloat(p), 0);
export const safeName = (n: string) => n.replace(/[^\w.-]+/g, '_').slice(0, 80);
const TIME = /^(\d+:){0,2}\d+(\.\d+)?$/;
const NUM = /^\d+(\.\d+)?$/;
const BAD = new Set(['-i', '-y', '-n', '-protocol_whitelist', '-filter_script', '-filter_complex_script', '-dump_attachment', '-attach']);

/** Tokenise custom args (no shell involved) and reject inputs, paths and URLs. */
export function parseArgs(str: string): { args: string[]; error?: string } {
  const args = Array.from(str.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)).map((m) => m[1] ?? m[2] ?? m[3]);
  for (const t of args) {
    if (BAD.has(t)) return { args, error: `Option ${t} is not allowed; input and output are set for you.` };
    if (/^\/|\.\.|^[a-z]{2,}:\/\//i.test(t)) return { args, error: `Paths and URLs are not allowed: ${t}` };
  }
  return { args };
}

export function validate(s: S): string | null {
  if (s.op === 'custom') return parseArgs(s.custom).error ?? null;
  for (const [k, v] of [['Width', s.w], ['Height', s.h], ['Frame rate', s.fps]]) if (v && !NUM.test(v)) return `${k} must be a number.`;
  if (s.targetMb && !NUM.test(s.targetMb)) return 'Target size must be a number in MB.';
  if (['trim', 'gif', 'thumb'].includes(s.op)) {
    for (const [k, v] of [['Start', s.start], ['End', s.end]]) if (v && !TIME.test(v)) return `${k} must be seconds or HH:MM:SS.`;
    if (s.start && s.end && sec(s.end) <= sec(s.start)) return 'End must be after start.';
  }
  for (const [k, v] of [['Crop width', s.cw], ['Crop height', s.ch], ['Crop x', s.cx], ['Crop y', s.cy]]) if (v && !/^\d+$/.test(v)) return `${k} must be a whole number.`;
  if ((s.cw && !s.ch) || (!s.cw && s.ch)) return 'Set both crop width and height, or neither.';
  if (/\b(a?movie|sendcmd|zmq|subtitles)\b/i.test(s.vfx)) return 'That filter reads files and is not allowed.';
  return null;
}

/** Visual filter builder output: video filters and audio filters. Only active for the Filters tool. */
export function filterChain(s: S) {
  const v: string[] = [], a: string[] = [];
  if (s.op === 'filters') {
    if (s.cw && s.ch) v.push(`crop=${s.cw}:${s.ch}:${s.cx || 0}:${s.cy || 0}`);
    if (s.rot === '90') v.push('transpose=1'); else if (s.rot === '180') v.push('hflip,vflip'); else if (s.rot === '270') v.push('transpose=2');
    if (s.flipH) v.push('hflip');
    if (s.flipV) v.push('vflip');
    if (s.bright !== 0 || s.contrast !== 1 || s.sat !== 1 || s.gamma !== 1) v.push(`eq=brightness=${s.bright}:contrast=${s.contrast}:saturation=${s.sat}:gamma=${s.gamma}`);
    if (s.blur > 0) v.push(`gblur=sigma=${s.blur}`);
    if (s.gray) v.push('hue=s=0');
    if (s.speed !== 1) { v.push(`setpts=PTS/${s.speed}`); let r = s.speed; while (r > 2) { a.push('atempo=2'); r /= 2; } a.push(`atempo=${r}`); }
    if (s.vol !== 1) a.push(`volume=${s.vol}`);
    if (s.vfx.trim()) v.push(s.vfx.trim());
  }
  return { v, a };
}
const clean = (v: string) => v.replace(/[\u0000-\u001f]/g, '').slice(0, 200);
const POS: Record<string, string> = { tl: '10:10', tr: 'W-w-10:10', bl: '10:H-h-10', br: 'W-w-10:H-h-10', c: '(W-w)/2:(H-h)/2' };
export interface Wm { name: string; pos: string; w: string }

export function buildArgs(s: S, inp: string, out: string, dur: number, wm?: Wm, aux?: string): string[] {
  const f = FORMATS[s.fmt];
  const a = ['-hide_banner', '-y'];
  const trim = s.op === 'trim';
  const timed = trim || s.op === 'gif' || s.op === 'thumb';
  if (timed && s.start) a.push('-ss', s.start);
  a.push('-i', inp);
  if (s.op === 'replace' && aux) a.push('-i', aux);
  else if (wm && !['custom', 'meta', 'replace'].includes(s.op) && !(trim && s.copy) && f.kind !== 'audio') a.push('-i', wm.name);
  else wm = undefined;
  if (timed && s.op !== 'thumb' && s.end) a.push('-t', String(sec(s.end) - sec(s.start || '0')));
  if (s.op === 'custom') return [...a, ...parseArgs(s.custom).args, out];
  if (trim && s.copy) return [...a, '-c', 'copy', out];
  if (s.op === 'meta') {
    const m = s.strip ? ['-map_metadata', '-1'] : [];
    for (const [k, v] of [['title', s.title], ['artist', s.artist], ['comment', s.comment]]) if (v) m.push('-metadata', `${k}=${clean(v)}`);
    return [...a, '-c', 'copy', ...m, out];
  }
  if (s.op === 'replace') return [...a, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', f.a ?? 'aac', '-b:a', s.abr + 'k', '-shortest', out];
  const { v: fv, a: fa } = filterChain(s);

  if (f.kind === 'audio') a.push('-vn');
  else {
    a.push('-c:v', f.v!);
    if (f.kind === 'image') {
      a.push('-frames:v', '1', '-an');
      if (f.v === 'mjpeg') a.push('-pix_fmt', 'yuvj420p', '-q:v', String(Math.round(31 - s.q * 0.29)));
      if (f.v === 'libwebp') a.push('-quality', String(s.q));
    } else if (f.v === 'gif') a.push('-an');
    else {
      const vb = s.op === 'compress' && +s.targetMb > 0 && dur > 0 ? Math.max(50, Math.floor((+s.targetMb * 8388608 * 0.96) / dur / 1000 - s.abr)) : 0;
      if (vb) a.push('-b:v', vb + 'k'); else a.push('-crf', String(s.crf));
      if (f.v === 'libx264') a.push('-preset', s.preset, '-pix_fmt', 'yuv420p');
      else { a.push('-deadline', 'good', '-cpu-used', '4'); if (!vb) a.push('-b:v', '0'); }
      if (s.fmt === 'mp4' || s.fmt === 'mov') a.push('-movflags', '+faststart');
    }
    const vf: string[] = [...fv];
    if (s.w || s.h) vf.push(`scale=${s.w || -2}:${s.h || -2}`);
    if (s.fps && f.kind === 'video') vf.push(`fps=${s.fps}`);
    if (f.v === 'gif' && !wm) vf.push('split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse');
    if (wm) {
      const pre = vf.length ? `[0:v]${vf.join(',')}[b];` : '';
      a.push('-filter_complex', `${pre}[1:v]scale=${wm.w}:-1[w];${vf.length ? '[b]' : '[0:v]'}[w]overlay=${POS[wm.pos] ?? POS.br}[v]`, '-map', '[v]', '-map', '0:a?');
    } else if (vf.length) a.push('-vf', vf.join(','));
  }
  if (f.a) {
    a.push('-c:a', f.a);
    if (fa.length) a.push('-af', fa.join(','));
    if (!['flac', 'pcm_s16le'].includes(f.a)) a.push('-b:a', s.abr + 'k');
  }
  return [...a, out];
}
