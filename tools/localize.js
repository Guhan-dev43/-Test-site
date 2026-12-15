// Makes the captured mirror self-contained:
//  1. downloads any asset still referenced from the live site / font+icon CDNs
//  2. rewrites those references to local paths
//  3. removes third-party tracker scripts from the HTML
// Usage: node tools/localize.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MIRROR = path.join(__dirname, '..', 'mirror');
const SITE = path.join(MIRROR, 'maveric-systems.com');
const EXT = path.join(MIRROR, '_ext');
const SITE_HOST = /^(www\.)?maveric-systems\.com$/;
const EXT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'use.fontawesome.com', 'cdn.jsdelivr.net'];
const ASSET_EXT = /\.(css|js|png|jpe?g|webp|svg|gif|woff2?|ttf|eot|otf|ico|json|map)$/i;
const URL_RE = /(?:https?:)?(?:\\?\/){2}(?:www\.)?(?:maveric-systems\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|use\.fontawesome\.com|cdn\.jsdelivr\.net)[^\s"'()<>\\]*/g;

const TRACKER_RE = /clarity\.ms|salespanel|factors\.ai|dreamdata|googletagmanager|google-analytics|facebook\.net|fbq\(|licdn\.com|lfeeder|visitorqueue|orginfo|googleadservices|doubleclick|_linkedin_partner_id|hotjar|gtag\(|dataLayer|analytics\.js|window\.clarity/i;

const norm = (u) => u.replace(/\\\//g, '/').replace(/^\/\//, 'https://').replace(/^http:/, 'https:');

function localFor(u) {
  const url = new URL(norm(u));
  if (SITE_HOST.test(url.host)) {
    const p = decodeURIComponent(url.pathname);
    return { web: p + url.search, file: path.join(SITE, p), remote: url.href, isAsset: ASSET_EXT.test(p), site: true };
  }
  let p = decodeURIComponent(url.pathname);
  const q = url.search ? '__' + crypto.createHash('sha1').update(url.search).digest('hex').slice(0, 8) : '';
  const ext = path.extname(p);
  const base = ext ? p.slice(0, -ext.length) : p;
  const isCss = url.host === 'fonts.googleapis.com' || ext === '.css';
  const rel = `${url.host}${base}${q}${ext || (isCss ? '.css' : '')}`;
  return { web: `/_ext/${rel}`, file: path.join(EXT, rel), remote: url.href, isAsset: true, site: false };
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out); else out.push(f);
  }
  return out;
}
const isText = (f) => /\.(html?|css|js)$/i.test(f);

async function download(l) {
  if (fs.existsSync(l.file)) return false;
  try {
    const r = await fetch(l.remote, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' } });
    if (!r.ok) { console.log('skip', r.status, l.remote); return false; }
    fs.mkdirSync(path.dirname(l.file), { recursive: true });
    fs.writeFileSync(l.file, Buffer.from(await r.arrayBuffer()));
    console.log('got', l.remote);
    return true;
  } catch (e) { console.log('fail', l.remote, e.message); return false; }
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); }));
}

function stripTrackers(html) {
  // <script ...>...</script> blocks that belong to trackers
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => (TRACKER_RE.test(m) || /recaptcha\/api|getnitropack/i.test(m) ? '' : m));
  // local stand-in so form code that expects grecaptcha keeps working without calling Google
  if (!html.includes('data-local-grecaptcha')) {
    html = html.replace('</head>', '<script data-local-grecaptcha>window.grecaptcha={ready:function(f){f()},execute:function(){return Promise.resolve("local-dev-token")},render:function(){return 0},reset:function(){}};</script></head>');
  }
  html = html.replace(/<noscript>[\s\S]*?<\/noscript>/gi, (m) => (/googletagmanager|facebook\.com\/tr|licdn|clarity/i.test(m) ? '' : m));
  html = html.replace(/<link\b[^>]*(?:preconnect|dns-prefetch)[^>]*>/gi, '');
  return html;
}

(async () => {
  // Phase 1: discover + download until no new files appear
  for (let round = 0; round < 6; round++) {
    const wanted = new Map();
    for (const f of [...walk(SITE), ...walk(EXT)].filter(isText)) {
      const txt = fs.readFileSync(f, 'utf8');
      for (const m of txt.matchAll(URL_RE)) {
        let u = m[0];
        // strip trailing punctuation that regex may swallow
        u = u.replace(/[;,]+$/, '');
        try { const l = localFor(u); if (l.isAsset) wanted.set(l.remote + '|' + l.file, l); } catch {}
      }
    }
    const todo = [...wanted.values()].filter((l) => !fs.existsSync(l.file));
    console.log(`round ${round}: ${todo.length} missing`);
    if (!todo.length) break;
    let got = 0;
    await pool(todo, 6, async (l) => { if (await download(l)) got++; });
    if (!got) break;
  }

  // Phase 2: rewrite
  let changed = 0;
  for (const f of [...walk(SITE), ...walk(EXT)].filter(isText)) {
    let txt = fs.readFileSync(f, 'utf8');
    const before = txt;
    txt = txt.replace(URL_RE, (m) => {
      const clean = m.replace(/[;,]+$/, '');
      const tail = m.slice(clean.length);
      try {
        const l = localFor(clean);
        const escaped = clean.includes('\\/');
        const w = l.site || fs.existsSync(l.file) ? l.web : clean;
        // JSON-escaped host-only match ("https:\/\/host" followed by "\/path"): drop it, the path follows
        if (escaped && l.site && w === '/') return tail;
        return (escaped ? w.replace(/\//g, '\\/') : w) + tail;
      } catch { return m; }
    });
    if (/\.html?$/i.test(f)) txt = stripTrackers(txt);
    if (txt !== before) { fs.writeFileSync(f, txt); changed++; }
  }
  console.log('rewrote', changed, 'files');
})();
