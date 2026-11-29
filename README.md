# ffpng
Every format. Every conversion. One browser.

    npm install   # postinstall copies the FFmpeg core into public/ffmpeg
    npm run dev   # http://localhost:3000

Deploy: push to GitHub and import in Vercel (no env vars or serverless functions needed).

Phase 1: inspect, convert, compress (presets or target size), resize, trim, custom args.
The format list is filtered by the encoders the loaded wasm build reports (`ffmpeg -encoders`).
Uses the single-thread core (@ffmpeg/core 0.12.6): slower than multithread, but no COOP/COEP headers.

Phase 2: multi-file queue (processed one at a time, memory released after each job), local history,
custom presets, keyboard shortcuts, optional image watermark (off unless enabled), and a CSP that limits
the page to its own origin so media never leaves the device.

Phase 3: tool sidebar (Convert, Extract audio, Thumbnail, GIF maker, Compress, Resize, Trim, Filters with a visual builder,
Replace audio, Metadata, Custom args), light/dark theme. Not yet built: merge/concat, subtitles, image sequences, text watermark.
