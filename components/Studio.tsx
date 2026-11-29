'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DEF, FORMATS, Op, S, buildArgs, safeName, sec, validate } from '@/lib/build';
import { Info, cancel, capabilities, probe, run } from '@/lib/ffmpeg';

const OPS: [Op, string][] = [['convert', 'Convert'], ['compress', 'Compress'], ['resize', 'Resize'], ['trim', 'Trim'], ['custom', 'Custom args']];
const PRESETS: Record<string, [number, string]> = { 'Maximum quality': [18, 'slow'], High: [20, 'medium'], Balanced: [23, 'medium'], Small: [28, 'fast'], 'Maximum compression': [33, 'slow'] };
const size = (n: number) => (n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(2) + ' MB' : (n / 1e3).toFixed(1) + ' KB');
const clock = (s: number) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '-');
const extOf = (n: string) => (n.split('.').pop() || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin';
const inp = 'w-full rounded-md border border-line bg-ink px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-amber';
const btn = 'rounded-md bg-amber px-4 py-1.5 text-sm font-semibold text-ink hover:brightness-110 disabled:opacity-40';
const ghost = 'rounded-md border border-line px-3 py-1.5 text-sm hover:bg-ink';
const box = 'rounded-lg border border-line bg-panel p-4';
const L = ({ t, children }: { t: string; children: React.ReactNode }) => (
  <label className="block text-xs text-fog">{t}<div className="mt-1 text-zinc-100">{children}</div></label>
);
const save = (name: string, text: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text])); a.download = name; a.click(); };

type Job = { id: number; file: File; info?: Info; status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'; out?: { url: string; size: number; name: string }; err?: string };
type Hist = { name: string; fmt: string; before: number; after: number; at: number };
const store = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem('ffpng:' + k) || '') as T; } catch { return d; } };
const persist = (k: string, v: unknown) => { try { localStorage.setItem('ffpng:' + k, JSON.stringify(v)); } catch {} };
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
  const t0 = useRef(0);
  const stopped = useRef(false);
  const stopAll = useRef(false);
  const nextId = useRef(1);
  const picker = useRef<HTMLInputElement>(null);
  const u = <K extends keyof S>(k: K, v: S[K]) => setS((x) => ({ ...x, [k]: v }));
  useEffect(() => { setHist(store('history', [])); setPresets(store('presets', [])); }, []);

  const ref = jobs.find((j) => j.info);
  const file = ref?.file ?? null;
  const info = ref?.info ?? null;
  const f = FORMATS[s.fmt];
  const wmBad = wm.on && s.op !== 'custom' && f.kind !== 'audio'
    ? (!wm.file || !wm.file.type.startsWith('image/') ? 'Choose a watermark image.' : !/^\d+$/.test(wm.w) ? 'Watermark width must be a whole number of pixels.' : null) : null;
  const bad = jobs.length ? validate(s) || wmBad : null;
  const wmOpt = wm.on && !wmBad && wm.file ? { name: 'wm.' + extOf(wm.file.name), pos: wm.pos, w: wm.w } : undefined;
  const args = useMemo(() => (file && info && !bad ? buildArgs(s, 'input.' + extOf(file.name), 'output.' + s.fmt, info.duration, wmOpt) : null), [file, info, s, bad, wm]);
  const cmd = args ? 'ffmpeg ' + args.map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(' ') : '';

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
      const total = s.op === 'trim' ? (s.end ? sec(s.end) : i.duration) - (s.start ? sec(s.start) : 0) : i.duration;
      const data = await run(job.file, inName, outName, buildArgs(s, inName, outName, i.duration, wmOpt), (t) => {
        const el = (performance.now() - t0.current) / 1000;
        const pct = total > 0 ? Math.min(1, t / total) : 0;
        setP({ pct, el, eta: pct > 0.02 ? (el * (1 - pct)) / pct : NaN, sp: el > 0 ? t / el : 0 });
      }, (l) => setLogs((x) => [...x.slice(-400), l]), wmOpt && wm.file ? { name: wmOpt.name, file: wm.file } : undefined);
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
  const showQ = s.op !== 'custom' && !(s.op === 'trim' && s.copy);

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4 pb-16">
      <header className="pt-4">
        <h1 className="text-3xl font-bold tracking-tight">ffpng</h1>
        <p className="text-sm text-fog">Every format. Every conversion. One browser.</p>
      </header>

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
          <ul className="mt-3 space-y-1 font-mono text-xs text-zinc-300">{info.streams.map((l, i) => <li key={i} className="break-words">{l}</li>)}</ul>
          {info.meta.length > 0 && <details className="mt-2 text-xs text-fog"><summary className="cursor-pointer">Metadata</summary><pre className="mt-1 whitespace-pre-wrap">{info.meta.join('\n')}</pre></details>}
        </section>
      )}

      {info && file && (
        <section className={box + ' space-y-4'}>
          <div className="flex flex-wrap gap-4">
            {OPS.map(([k, n]) => (
              <button key={k} onClick={() => u('op', k)} className={'border-b-2 pb-1 text-sm ' + (s.op === k ? 'border-amber text-white' : 'border-transparent text-fog hover:text-white')}>{n}</button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <L t="Output format"><select className={inp} value={s.fmt} onChange={(e) => u('fmt', e.target.value)}>{avail.map((k) => <option key={k}>{k}</option>)}</select></L>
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

          {s.op === 'trim' && (
            <div className="grid gap-3 sm:grid-cols-3">
              <L t="Start (seconds or HH:MM:SS)"><input className={inp} value={s.start} onChange={(e) => u('start', e.target.value)} placeholder="0" /></L>
              <L t="End"><input className={inp} value={s.end} onChange={(e) => u('end', e.target.value)} placeholder="end of file" /></L>
              <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={s.copy} onChange={(e) => u('copy', e.target.checked)} className="accent-amber" />Copy streams without re-encoding (cuts land on keyframes)</label>
            </div>
          )}

          {s.op === 'custom' && (
            <L t="FFmpeg arguments, placed between the input and the output">
              <textarea className={inp + ' h-20 font-mono'} value={s.custom} onChange={(e) => u('custom', e.target.value)} placeholder='-c:v libx264 -crf 20 -vf "scale=1280:-2"' />
            </L>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {presets.map((x) => (
              <span key={x.name} className="flex items-center rounded-md border border-line text-sm">
                <button className="px-2 py-1 hover:text-amber" onClick={() => setS(x.s)}>{x.name}</button>
                <button aria-label={`Delete preset ${x.name}`} className="px-2 text-fog hover:text-red-400" onClick={() => delPreset(x.name)}>×</button>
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

          {bad && <p className="text-sm text-red-400">{bad}</p>}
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

      {err && <p className="rounded-md border border-red-900 bg-red-950/40 p-3 text-sm text-red-300">{err}</p>}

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
                  <span className="flex shrink-0 items-center gap-3 text-fog">{LABEL[j.status]}{j.status !== 'running' && <button className="hover:text-red-400" onClick={() => rm(j)}>Remove</button>}</span>
                </div>
                {j.err && <p className="text-red-300">{j.err}</p>}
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
  );
}
