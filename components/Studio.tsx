'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DEF, FILTER_RESET, FORMATS, Op, S, buildArgs, safeName, sec, validate } from '@/lib/build';
import { Info, cancel, capabilities, probe, run } from '@/lib/ffmpeg';

const OPS: [Op, string][] = [['convert', 'Convert'], ['compress', 'Compress'], ['resize', 'Resize'], ['trim', 'Trim'], ['custom', 'Custom args']];
const PRESETS: Record<string, [number, string]> = { 'Maximum quality': [18, 'slow'], High: [20, 'medium'], Balanced: [23, 'medium'], Small: [28, 'fast'], 'Maximum compression': [33, 'slow'] };
const size = (n: number) => (n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(2) + ' MB' : (n / 1e3).toFixed(1) + ' KB');
const clock = (s: number) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '-');
const extOf = (n: string) => (n.split('.').pop() || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin';
const inp = 'w-full rounded-md border border-line bg-ink px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-amber';
const btn = 'rounded-md bg-amber px-4 py-1.5 text-sm font-semibold text-[#15171c] hover:brightness-110 disabled:opacity-40';
const ghost = 'rounded-md border border-line px-3 py-1.5 text-sm hover:bg-ink';
const box = 'rounded-lg border border-line bg-panel p-4';
const L = ({ t, children }: { t: string; children: React.ReactNode }) => (
  <label className="block text-xs text-fog">{t}<div className="mt-1 text-main">{children}</div></label>
);
const save = (name: string, text: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text])); a.download = name; a.click(); };

type Job = { id: number; file: File; info?: Info; status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'; out?: { url: string; size: number; name: string }; err?: string };
type Hist = { name: string; fmt: string; before: number; after: number; at: number };
const store = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem('ffpng:' + k) || '') as T; } catch { return d; } };
const persist = (k: string, v: unknown) => { try { localStorage.setItem('ffpng:' + k, JSON.stringify(v)); } catch {} };
const TOOLS: { g: string; items: [Op, string, string][] }[] = [
  { g: 'Convert', items: [['convert', 'Convert', 'Any format to any format'], ['audio', 'Extract audio', 'Pull the sound out of a video'], ['thumb', 'Thumbnail', 'Save a single frame as an image'], ['gif', 'GIF maker', 'Turn a clip into an animated GIF']] },
  { g: 'Video', items: [['compress', 'Compress', 'Smaller files, with presets or a target size'], ['resize', 'Resize', 'Change the width and height'], ['trim', 'Trim', 'Cut out a time range'], ['filters', 'Filters', 'Crop, rotate, color, blur, speed and volume'], ['replace', 'Replace audio', 'Swap in a different soundtrack'], ['meta', 'Metadata', 'Strip or edit tags without re-encoding']] },
  { g: 'Advanced', items: [['custom', 'Custom args', 'Run your own FFmpeg options, validated for safety']] },
];
const fmtsFor = (op: Op, avail: string[]) => avail.filter((k) => (op === 'audio' ? FORMATS[k].kind === 'audio' : op === 'thumb' ? FORMATS[k].kind === 'image' : op === 'gif' ? k === 'gif' : op === 'replace' ? FORMATS[k].kind === 'video' && k !== 'gif' : true));
const LABEL = { queued: 'Waiting', running: 'Processing', done: 'Done', error: 'Failed', cancelled: 'Cancelled' };

export default function Studio() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const jobsRef = useRef<Job[]>([]);
  const setJ = (fn: (j: Job[]) => Job[]) => { jobsRef.current = fn(jobsRef.current); setJobs(jobsRef.current); };
  const upd = (id: number, patch: Partial<Job>) => setJ((j) => j.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const [avail, setAvail] = useState<string[]>(Object.keys(FORMATS));
  const [s, setS] = useState<S>(DEF);
  const [wm, setWm] = useState<{ on: boolean; file: File | null; pos: string; w: string }>({ on: false, file: null, pos: 'br', w: '160' });
  const [busy, setBusy] = useState<'' | 'loading' | 'running'>('');
  const [p, setP] = useState({ pct: 0, el: 0, eta: NaN, sp: 0 });
  const [logs, setLogs] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [hist, setHist] = useState<Hist[]>([]);
  const [presets, setPresets] = useState<{ name: string; s: S }[]>([]);
  const [pname, setPname] = useState('');
  const [aux, setAux] = useState<File | null>(null);
  const [dark, setDark] = useState(true);
  const [srcUrl, setSrcUrl] = useState('');
  const t0 = useRef(0);
  const stopped = useRef(false);
  const stopAll = useRef(false);
  const nextId = useRef(1);
  const picker = useRef<HTMLInputElement>(null);
  const u = <K extends keyof S>(k: K, v: S[K]) => setS((x) => ({ ...x, [k]: v }));
  useEffect(() => { setHist(store('history', [])); setPresets(store('presets', [])); setDark(document.documentElement.classList.contains('dark')); }, []);

  const ref = jobs.find((j) => j.info);
  const file = ref?.file ?? null;
  const info = ref?.info ?? null;
  useEffect(() => {
    if (!file) { setSrcUrl(''); return; }
    const url = URL.createObjectURL(file); setSrcUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const f = FORMATS[s.fmt];
  const wmBad = wm.on && s.op !== 'custom' && f.kind !== 'audio'
    ? (!wm.file || !wm.file.type.startsWith('image/') ? 'Choose a watermark image.' : !/^\d+$/.test(wm.w) ? 'Watermark width must be a whole number of pixels.' : null) : null;
  const auxBad = s.op === 'replace' && !aux ? 'Choose the new audio file.' : null;
  const auxName = aux ? 'aux.' + extOf(aux.name) : undefined;
  const bad = jobs.length ? validate(s) || wmBad || auxBad : null;
  const wmOpt = wm.on && !wmBad && wm.file ? { name: 'wm.' + extOf(wm.file.name), pos: wm.pos, w: wm.w } : undefined;
  const args = useMemo(() => (file && info && !bad ? buildArgs(s, 'input.' + extOf(file.name), 'output.' + s.fmt, info.duration, wmOpt, auxName) : null), [file, info, s, bad, wm, aux]);
  const cmd = args ? 'ffmpeg ' + args.map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(' ') : '';

  function pickTool(op: Op) {
    const ok = fmtsFor(op, avail);
    const ext = file ? extOf(file.name).toLowerCase() : '';
    const fmt = (op === 'meta' || op === 'replace') && ok.includes(ext) ? ext : ok.includes(s.fmt) ? s.fmt : ok[0] ?? s.fmt;
    setS((x) => ({ ...x, op, fmt, ...(op === 'gif' ? { fps: x.fps || '12', w: x.w || '480' } : x.op === 'gif' ? { fps: '', w: '' } : {}) }));
  }
  function toggleTheme() { const d = !dark; setDark(d); document.documentElement.classList.toggle('dark', d); persist('theme', d ? 'dark' : 'light'); }

  async function add(fl: FileList | File[] | null) {
    const list = Array.from(fl ?? []);
    if (!list.length) return;
    const firstBatch = jobsRef.current.length === 0;
    setJ((j) => [...j, ...list.map((file) => ({ id: nextId.current++, file, status: 'queued' as const }))]);
    if (!firstBatch) return;
    const target = jobsRef.current[0];
    setErr(''); setBusy('loading');
    try {
      const caps = await capabilities();
      const ok = Object.keys(FORMATS).filter((k) => FORMATS[k].need.every((n) => caps.has(n)));
      setAvail(ok);
      if (!ok.includes(s.fmt) && ok[0]) u('fmt', ok[0]);
      upd(target.id, { info: await probe(target.file, 'input.' + extOf(target.file.name)) });
    } catch (x) { setErr(x instanceof Error ? x.message : String(x)); }
    setBusy('');
  }

  async function runJob(job: Job) {
    upd(job.id, { status: 'running' }); setLogs([]); setErr(''); stopped.current = false; t0.current = performance.now();
    const inName = 'input.' + extOf(job.file.name), outName = 'output.' + s.fmt;
    try {
      const i = job.info ?? (await probe(job.file, inName));
      const total = ['trim', 'gif'].includes(s.op) ? (s.end ? sec(s.end) : i.duration) - (s.start ? sec(s.start) : 0) : i.duration;
      const data = await run(job.file, inName, outName, buildArgs(s, inName, outName, i.duration, wmOpt, auxName), (t) => {
        const el = (performance.now() - t0.current) / 1000;
        const pct = total > 0 ? Math.min(1, t / total) : 0;
        setP({ pct, el, eta: pct > 0.02 ? (el * (1 - pct)) / pct : NaN, sp: el > 0 ? t / el : 0 });
      }, (l) => setLogs((x) => [...x.slice(-400), l]), s.op === 'replace' && aux && auxName ? { name: auxName, file: aux } : wmOpt && wm.file ? { name: wmOpt.name, file: wm.file } : undefined);
      const blob = new Blob([data as unknown as BlobPart]);
      upd(job.id, { status: 'done', info: i, out: { url: URL.createObjectURL(blob), size: blob.size, name: `${safeName(job.file.name.replace(/\.[^.]+$/, ''))}-ffpng.${s.fmt}` } });
      const h = [{ name: job.file.name, fmt: s.fmt, before: job.file.size, after: blob.size, at: Date.now() }, ...store<Hist[]>('history', [])].slice(0, 20);
      persist('history', h); setHist(h);
    } catch (x) { upd(job.id, { status: stopped.current ? 'cancelled' : 'error', err: (x instanceof Error ? x.message : String(x)) + ' Check the log below.' }); }
  }

  async function go() {
    if (busy || bad) return;
    setBusy('running'); stopAll.current = false;
    for (;;) {
      const j = jobsRef.current.find((x) => x.status === 'queued');
      if (!j || stopAll.current) break;
      await runJob(j);
    }
    setBusy('');
  }
  function stop() { if (busy !== 'running') return; stopAll.current = true; stopped.current = true; cancel(); }
  function rm(j: Job) { if (j.out) URL.revokeObjectURL(j.out.url); setJ((x) => x.filter((y) => y.id !== j.id)); }
  function savePreset() {
    const n = pname.trim(); if (!n) return;
    const l = [...presets.filter((x) => x.name !== n), { name: n, s: { ...s, start: '', end: '' } }];
    setPresets(l); persist('presets', l); setPname('');
  }
  function delPreset(n: string) { const l = presets.filter((x) => x.name !== n); setPresets(l); persist('presets', l); }

  const act = useRef({ go, stop });
  act.current = { go, stop };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const m = e.ctrlKey || e.metaKey;
      if (m && e.key === 'Enter') { e.preventDefault(); act.current.go(); }
      else if (m && e.key.toLowerCase() === 'o') { e.preventDefault(); picker.current?.click(); }
      else if (e.key === 'Escape') act.current.stop();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const kind = s.fmt === 'gif' ? 'image' : f.kind;
  const showQ = !['custom', 'meta', 'replace'].includes(s.op) && !(s.op === 'trim' && s.copy);
  const fmts = fmtsFor(s.op, avail);
  const tool = TOOLS.flatMap((g) => g.items).find((x) => x[0] === s.op)!;
  const pv = {
    filter: `brightness(${1 + s.bright}) contrast(${s.contrast}) saturate(${s.sat}) blur(${s.blur / 2}px)${s.gray ? ' grayscale(1)' : ''}`,
    transform: `rotate(${s.rot}deg) scaleX(${s.flipH ? -1 : 1}) scaleY(${s.flipV ? -1 : 1})`,
  };

  return (
    <div className="mx-auto max-w-6xl p-4 pb-16">
      <header className="flex items-start justify-between gap-3 pb-4 pt-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">ffpng</h1>
          <p className="text-sm text-fog">Every format. Every conversion. One browser.</p>
        </div>
        <button className={ghost} onClick={toggleTheme} aria-label="Switch between light and dark theme">{dark ? 'Light mode' : 'Dark mode'}</button>
      </header>
      <div className="flex flex-col gap-4 md:flex-row">
        <nav aria-label="Tools" className="flex shrink-0 gap-3 overflow-x-auto pb-1 md:sticky md:top-4 md:block md:w-56 md:space-y-4 md:self-start md:overflow-visible">
          {TOOLS.map((g) => (
            <div key={g.g} className="flex gap-1 md:block md:space-y-0.5">
              <p className="hidden px-3 pb-1 text-xs font-medium text-fog md:block">{g.g}</p>
              {g.items.map(([k, n, d]) => (
                <button key={k} title={d} onClick={() => pickTool(k)} aria-current={s.op === k ? 'page' : undefined}
                  className={'whitespace-nowrap rounded-md px-3 py-2 text-left text-sm md:block md:w-full ' + (s.op === k ? 'bg-panel font-medium text-main shadow-[inset_2px_0_0_rgb(var(--amber))]' : 'text-fog hover:text-main')}>{n}</button>
              ))}
            </div>
          ))}
        </nav>
        <main className="min-w-0 flex-1 space-y-4">
      <div>
        <h2 className="text-xl font-semibold">{tool[1]}</h2>
        <p className="text-sm text-fog">{tool[2]}</p>
      </div>

      <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); add(e.dataTransfer.files); }}
        className="rounded-lg border border-dashed border-line p-8 text-center">
        <p className="mb-3">{jobs.length ? `${jobs.length} file${jobs.length > 1 ? 's' : ''} in the queue` : 'Drop video, audio or image files here'}</p>
        <label className={ghost + ' cursor-pointer'}>{jobs.length ? 'Add more files' : 'Browse files'}
          <input ref={picker} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </label>
        <p className="mt-3 text-xs text-fog">Converting, compressing and every other tool runs on your device. Files are never uploaded, and the page is blocked from making outside network requests.</p>
      </div>

      {busy === 'loading' && <p className="text-sm text-fog">Loading FFmpeg and reading your file…</p>}

      {info && file && (
        <section className={box}>
          <h2 className="mb-2 font-medium">Media info</h2>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {[['File size', size(file.size)], ['Container', info.container || '-'], ['Duration', clock(info.duration)], ['Bitrate', info.bitrate || '-']].map(([k, v]) => (
              <div key={k}><dt className="text-xs text-fog">{k}</dt><dd className="break-words">{v}</dd></div>
            ))}
          </dl>
          <ul className="mt-3 space-y-1 font-mono text-xs text-main">{info.streams.map((l, i) => <li key={i} className="break-words">{l}</li>)}</ul>
          {info.meta.length > 0 && <details className="mt-2 text-xs text-fog"><summary className="cursor-pointer">Metadata</summary><pre className="mt-1 whitespace-pre-wrap">{info.meta.join('\n')}</pre></details>}
        </section>
      )}

      {info && file && (
        <section className={box + ' space-y-4'}>
          <div className="grid gap-3 sm:grid-cols-3">
            <L t="Output format"><select className={inp} value={s.fmt} onChange={(e) => u('fmt', e.target.value)}>{fmts.map((k) => <option key={k}>{k}</option>)}</select></L>
            {showQ && f.kind === 'video' && f.v !== 'gif' && <L t={`Quality (CRF ${s.crf}, lower is better)`}><input type="range" min={0} max={51} value={s.crf} onChange={(e) => u('crf', +e.target.value)} className="w-full accent-amber" /></L>}
            {showQ && f.kind === 'image' && <L t={`Quality ${s.q}`}><input type="range" min={1} max={100} value={s.q} onChange={(e) => u('q', +e.target.value)} className="w-full accent-amber" /></L>}
            {showQ && f.a && !['flac', 'wav'].includes(s.fmt) && <L t="Audio bitrate"><select className={inp} value={s.abr} onChange={(e) => u('abr', +e.target.value)}>{[64, 96, 128, 192, 256, 320].map((b) => <option key={b} value={b}>{b} kbps</option>)}</select></L>}
            {showQ && f.v === 'libx264' && <L t="Encoder speed"><select className={inp} value={s.preset} onChange={(e) => u('preset', e.target.value)}>{['ultrafast', 'veryfast', 'fast', 'medium', 'slow', 'slower'].map((x) => <option key={x}>{x}</option>)}</select></L>}
            {showQ && f.kind !== 'audio' && <>
              <L t="Width (px, optional)"><input className={inp} inputMode="numeric" value={s.w} onChange={(e) => u('w', e.target.value)} placeholder="auto" /></L>
              <L t="Height (px, optional)"><input className={inp} inputMode="numeric" value={s.h} onChange={(e) => u('h', e.target.value)} placeholder="auto" /></L>
            </>}
            {showQ && f.kind === 'video' && <L t="Frame rate (optional)"><input className={inp} inputMode="decimal" value={s.fps} onChange={(e) => u('fps', e.target.value)} placeholder="source" /></L>}
          </div>

          {s.op === 'compress' && f.kind === 'video' && f.v !== 'gif' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">{Object.entries(PRESETS).map(([n, [c, pr]]) => <button key={n} className={ghost} onClick={() => setS((x) => ({ ...x, crf: c, preset: pr, targetMb: '' }))}>{n}</button>)}</div>
              <div className="max-w-xs"><L t="Target file size in MB (overrides quality)"><input className={inp} inputMode="decimal" value={s.targetMb} onChange={(e) => u('targetMb', e.target.value)} placeholder="none" /></L></div>
              {s.targetMb && <p className="text-xs text-fog">Estimate only: single-pass encoding lands near the target, not exactly on it.</p>}
            </div>
          )}

          {['trim', 'gif', 'thumb'].includes(s.op) && (
            <div className="grid gap-3 sm:grid-cols-3">
              <L t="Start (seconds or HH:MM:SS)"><input className={inp} value={s.start} onChange={(e) => u('start', e.target.value)} placeholder="0" /></L>
              {s.op !== 'thumb' && <L t="End"><input className={inp} value={s.end} onChange={(e) => u('end', e.target.value)} placeholder="end of file" /></L>}
              {s.op === 'trim' && <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={s.copy} onChange={(e) => u('copy', e.target.checked)} className="accent-amber" />Copy streams without re-encoding (cuts land on keyframes)</label>}
            </div>
          )}

          {s.op === 'custom' && (
            <L t="FFmpeg arguments, placed between the input and the output">
              <textarea className={inp + ' h-20 font-mono'} value={s.custom} onChange={(e) => u('custom', e.target.value)} placeholder='-c:v libx264 -crf 20 -vf "scale=1280:-2"' />
            </L>
          )}

          {s.op === 'filters' && (
            <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
              <div className="grid gap-3 sm:grid-cols-2">
                {([['Brightness', 'bright', -1, 1, 0.05], ['Contrast', 'contrast', 0, 2, 0.05], ['Saturation', 'sat', 0, 3, 0.05], ['Gamma', 'gamma', 0.1, 3, 0.05], ['Blur', 'blur', 0, 20, 0.5], ['Speed', 'speed', 0.5, 4, 0.25], ['Volume', 'vol', 0, 3, 0.05]] as const).map(([n, k, min, max, step]) => (
                  <L key={k} t={`${n}: ${s[k]}`}><input type="range" min={min} max={max} step={step} value={s[k]} onChange={(e) => u(k, +e.target.value)} className="w-full accent-amber" /></L>
                ))}
                <L t="Rotate"><select className={inp} value={s.rot} onChange={(e) => u('rot', e.target.value)}>{['0', '90', '180', '270'].map((r) => <option key={r} value={r}>{r} degrees</option>)}</select></L>
                <div className="flex flex-wrap items-end gap-4 pb-2">
                  {([['flipH', 'Flip horizontal'], ['flipV', 'Flip vertical'], ['gray', 'Grayscale']] as const).map(([k, n]) => (
                    <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s[k]} onChange={(e) => u(k, e.target.checked)} className="accent-amber" />{n}</label>
                  ))}
                </div>
                <L t="Crop (width, height, x, y in pixels)">
                  <div className="grid grid-cols-4 gap-1">{(['cw', 'ch', 'cx', 'cy'] as const).map((k) => <input key={k} className={inp} inputMode="numeric" value={s[k]} placeholder={k[1]} onChange={(e) => u(k, e.target.value)} />)}</div>
                </L>
                <L t="Custom filter expression (optional)"><input className={inp + ' font-mono'} value={s.vfx} onChange={(e) => u('vfx', e.target.value)} placeholder="vignette,unsharp" /></L>
                <div><button className={ghost} onClick={() => setS((x) => ({ ...x, ...FILTER_RESET }))}>Reset filters</button></div>
              </div>
              {srcUrl && info?.streams.some((l) => /Video:/.test(l)) && (
                <div className="self-start overflow-hidden rounded-md bg-black">
                  {file?.type.startsWith('image/') ? <img src={srcUrl} alt="Filter preview" style={pv} className="max-h-56 w-full object-contain" /> : <video src={srcUrl} muted controls style={pv} className="max-h-56 w-full object-contain" />}
                  <p className="bg-panel p-2 text-xs text-fog">Approximate preview. The export uses FFmpeg's own filters.</p>
                </div>
              )}
            </div>
          )}

          {s.op === 'replace' && <L t="New audio file (the video track is kept as is)"><input type="file" accept="audio/*" className={inp} onChange={(e) => setAux(e.target.files?.[0] ?? null)} /></L>}

          {s.op === 'meta' && (
            <div className="space-y-3">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.strip} onChange={(e) => u('strip', e.target.checked)} className="accent-amber" />Remove all existing metadata first</label>
              <div className="grid gap-3 sm:grid-cols-3">
                {([['title', 'Title'], ['artist', 'Artist'], ['comment', 'Comment']] as const).map(([k, n]) => <L key={k} t={n}><input className={inp} maxLength={200} value={s[k]} onChange={(e) => u(k, e.target.value)} /></L>)}
              </div>
              <p className="text-xs text-fog">Streams are copied, not re-encoded, so this is fast and lossless.</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {presets.map((x) => (
              <span key={x.name} className="flex items-center rounded-md border border-line text-sm">
                <button className="px-2 py-1 hover:text-amber" onClick={() => setS(x.s)}>{x.name}</button>
                <button aria-label={`Delete preset ${x.name}`} className="px-2 text-fog hover:text-red-500" onClick={() => delPreset(x.name)}>×</button>
              </span>
            ))}
            <input className={inp + ' max-w-[10rem]'} value={pname} onChange={(e) => setPname(e.target.value)} placeholder="Preset name" />
            <button className={ghost} disabled={!pname.trim()} onClick={savePreset}>Save settings as preset</button>
          </div>

          {showQ && f.kind !== 'audio' && (
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={wm.on} onChange={(e) => setWm((x) => ({ ...x, on: e.target.checked }))} className="accent-amber" />Add an image watermark (off unless you turn it on)</label>
              {wm.on && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <L t="Watermark image"><input type="file" accept="image/*" className={inp} onChange={(e) => setWm((x) => ({ ...x, file: e.target.files?.[0] ?? null }))} /></L>
                  <L t="Position"><select className={inp} value={wm.pos} onChange={(e) => setWm((x) => ({ ...x, pos: e.target.value }))}>{[['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right'], ['c', 'Center']].map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></L>
                  <L t="Watermark width (px)"><input className={inp} inputMode="numeric" value={wm.w} onChange={(e) => setWm((x) => ({ ...x, w: e.target.value }))} /></L>
                </div>
              )}
            </div>
          )}

          {bad && <p className="text-sm text-red-500">{bad}</p>}
          {cmd && <pre className="overflow-x-auto rounded-md bg-ink p-3 font-mono text-xs text-fog">{cmd}</pre>}

          <div className="flex flex-wrap gap-2">
            <button className={btn} disabled={!args || busy !== '' || !jobs.some((j) => j.status === 'queued')} onClick={go}>{busy === 'running' ? 'Processing…' : `Start processing (${jobs.filter((j) => j.status === 'queued').length})`}</button>
            {busy === 'running' && <button className={ghost} onClick={stop}>Stop</button>}
            <button className={ghost} disabled={!cmd} onClick={() => navigator.clipboard.writeText(cmd)}>Copy command</button>
            <span className="self-center text-xs text-fog">Ctrl/Cmd+Enter starts, Ctrl/Cmd+O adds files, Esc stops</span>
          </div>
        </section>
      )}

      {busy === 'running' && (
        <section className={box}>
          <div className="h-2 overflow-hidden rounded bg-ink"><div className="h-full bg-amber transition-all" style={{ width: `${p.pct * 100}%` }} /></div>
          <p className="mt-2 text-sm text-fog">{p.pct > 0 ? `${Math.round(p.pct * 100)}% done` : 'Working…'}. Elapsed {clock(p.el)}, remaining {clock(p.eta)}, speed {p.sp.toFixed(2)}x</p>
        </section>
      )}

      {err && <p className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-500">{err}</p>}

      {jobs.length > 0 && (
        <section className={box + ' space-y-2'}>
          <div className="flex items-center justify-between">
            <h2 className="font-medium">Queue</h2>
            <button className={ghost} onClick={() => { jobs.forEach((j) => j.status !== 'running' && j.out && URL.revokeObjectURL(j.out.url)); setJ((x) => x.filter((j) => j.status === 'running')); }}>Clear all</button>
          </div>
          <ul className="divide-y divide-line">
            {jobs.map((j) => (
              <li key={j.id} className="space-y-2 py-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 break-words">{j.file.name} <span className="text-fog">({size(j.file.size)})</span></span>
                  <span className="flex shrink-0 items-center gap-3 text-fog">{LABEL[j.status]}{j.status !== 'running' && <button className="hover:text-red-500" onClick={() => rm(j)}>Remove</button>}</span>
                </div>
                {j.err && <p className="text-red-500">{j.err}</p>}
                {j.out && (
                  <div className="space-y-2">
                    <p>{size(j.file.size)} before, {size(j.out.size)} after <span className="text-fog">({j.out.size < j.file.size ? `${Math.round((1 - j.out.size / j.file.size) * 100)}% smaller` : `${Math.round((j.out.size / j.file.size - 1) * 100)}% larger`}, measured)</span></p>
                    {kind === 'video' && <video src={j.out.url} preload="none" controls className="max-h-72 w-full rounded-md bg-black" />}
                    {kind === 'audio' && <audio src={j.out.url} preload="none" controls className="w-full" />}
                    {kind === 'image' && <img src={j.out.url} alt="Result preview" className="max-h-72 rounded-md" />}
                    <a href={j.out.url} download={j.out.name} className={btn + ' inline-block'}>Download {j.out.name}</a>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {logs.length > 0 && (
        <details className={box}>
          <summary className="cursor-pointer text-sm">FFmpeg log ({logs.length} lines)</summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap font-mono text-xs text-fog">{logs.join('\n')}</pre>
          <button className={ghost + ' mt-2'} onClick={() => save('ffpng-log.txt', logs.join('\n'))}>Export log</button>
        </details>
      )}
      {hist.length > 0 && (
        <section className={box}>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-medium">History</h2>
            <button className={ghost} onClick={() => { setHist([]); persist('history', []); }}>Clear history</button>
          </div>
          <ul className="space-y-1 text-sm text-fog">{hist.map((h, i) => <li key={i} className="break-words">{h.name} to {h.fmt}: {size(h.before)} to {size(h.after)}, {new Date(h.at).toLocaleString()}</li>)}</ul>
          <p className="mt-2 text-xs text-fog">Kept only in this browser. File contents are never saved.</p>
        </section>
      )}
        </main>
      </div>
    </div>
  );
}
