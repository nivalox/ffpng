import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';

let ff: FFmpeg | null = null;
let sink: ((l: string) => void) | null = null;
let written: File | null = null;
let caps: Set<string> | null = null;

/** Loads the self-hosted single-thread core on first use (FFmpeg runs in its own Web Worker). */
export async function engine() {
  if (ff?.loaded) return ff;
  ff = new FFmpeg();
  ff.on('log', ({ message }) => sink?.(message));
  await ff.load({
    coreURL: await toBlobURL('/ffmpeg/ffmpeg-core.js', 'text/javascript'),
    wasmURL: await toBlobURL('/ffmpeg/ffmpeg-core.wasm', 'application/wasm'),
  });
  return ff;
}

/** Kills the worker, freeing all memory; the engine reloads on next use. */
export function cancel() { ff?.terminate(); ff = null; written = null; }

async function exec(args: string[], onLog?: (l: string) => void) {
  const f = await engine();
  const lines: string[] = [];
  sink = (l) => { lines.push(l); onLog?.(l); };
  try { return { code: await f.exec(args), lines }; } finally { sink = null; }
}

async function put(file: File, name: string) {
  const f = await engine();
  if (written !== file) { await f.writeFile(name, await fetchFile(file)); written = file; }
  return f;
}

/** Asks the loaded build which encoders it really has. */
export async function capabilities() {
  if (caps) return caps;
  const { lines } = await exec(['-hide_banner', '-encoders']);
  caps = new Set();
  for (const l of lines) { const m = l.match(/^\s*[VAS][.\w]{5}\s+(\S+)/); if (m) caps.add(m[1]); }
  return caps;
}

export interface Info { duration: number; container: string; bitrate: string; streams: string[]; meta: string[] }

/** ffprobe is not in the wasm build, so inspection parses `ffmpeg -i` output. */
export async function probe(file: File, name: string): Promise<Info> {
  await put(file, name);
  const { lines } = await exec(['-hide_banner', '-i', name]);
  const txt = lines.join('\n');
  const d = txt.match(/Duration: (\d+):(\d+):(\d+\.\d+)/);
  return {
    duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0,
    container: txt.match(/Input #0, (.+?), from/)?.[1] ?? '',
    bitrate: txt.match(/bitrate: (\d+ kb\/s)/)?.[1] ?? '',
    streams: lines.filter((l) => /^\s*Stream #/.test(l)).map((l) => l.trim().replace(/^Stream #\d+:/, '#')),
    meta: lines.filter((l) => /^ {4}\w[\w ]*: /.test(l)).map((l) => l.trim()),
  };
}

export async function run(file: File, inp: string, out: string, args: string[], onTime: (sec: number) => void, onLog: (l: string) => void, extra?: { name: string; file: File }) {
  const f = await put(file, inp);
  if (extra) await f.writeFile(extra.name, await fetchFile(extra.file));
  const h = ({ time }: { time: number }) => onTime(time / 1e6);
  f.on('progress', h);
  try {
    const { code } = await exec(args, onLog);
    if (code !== 0) throw new Error(`FFmpeg exited with code ${code}`);
    return (await f.readFile(out)) as Uint8Array;
  } finally {
    f.off('progress', h);
    try { await f.deleteFile(out); } catch {}
    try { await f.deleteFile(inp); if (extra) await f.deleteFile(extra.name); } catch {}
    written = null;
  }
}
