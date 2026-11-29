/** Single-threaded FFmpeg core: no COOP/COEP headers needed. The CSP keeps everything local: the page can only talk to its own origin. */
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:" + (process.env.NODE_ENV === 'production' ? '' : ' ws:'),
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'", "base-uri 'self'", "form-action 'none'",
].join('; ');

export default {
  reactStrictMode: true,
  webpack: (c) => { c.module.exprContextCritical = false; return c; },
  async headers() {
    return [
      { source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: csp }] },
      { source: '/ffmpeg/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
    ];
  },
};
