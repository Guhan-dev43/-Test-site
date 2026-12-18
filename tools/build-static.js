// Builds dist/: a clean, self-contained static copy of the site from mirror/maveric-systems.com.
//  - HTML: drops WordPress discovery links (pingback, RSD, REST, oEmbed, feeds, shortlink, generator),
//    NitroPack beacon scripts, and the nitro-exclude attributes
//  - Files: hardlinked (no 2 GB copy), minus PHP, source maps, readmes and translation files
//  - Report: lists any local reference in the output that points at a file that does not exist
// Usage: node tools/build-static.js [--check-only]
// Run tools/fetch-pages.js + tools/localize.js first if mirror/ is missing.
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'mirror', 'maveric-systems.com');
const SRC_EXT = path.join(__dirname, '..', 'mirror', '_ext');
const DIST = path.join(__dirname, '..', 'dist');
const checkOnly = process.argv.includes('--check-only');

const SKIP_FILE = /\.(php|map|md|po|pot|mo)$|(^|\/)(readme|license|changelog)(\.txt)?$/i;
// Feed pages are RSS stubs in the capture; a static site has no feed to serve.
const SKIP_DIR = /^(feed|comments)(\/|$)/;

function walk(dir, base = '', out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) walk(path.join(dir, e.name), rel, out); else out.push(rel);
  }
  return out;
}

const LINK_RELS = /rel=["']?(?:pingback|EditURI|https:\/\/api\.w\.org\/|shortlink|wlwmanifest)["']?/i;
const LINK_ALT = /rel=["']alternate["'][^>]*type=["'](?:application\/(?:rss\+xml|json(?:\+oembed)?)|text\/xml\+oembed)["']/i;

function cleanHtml(html) {
  html = html.replace(/<link\b[^>]*>/gi, (m) => (LINK_RELS.test(m) || LINK_ALT.test(m) ? '' : m));
  html = html.replace(/<meta\b[^>]*name=["']generator["'][^>]*>/gi, '');
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) =>
    /nitro-telemetry-meta|NPTelemetryMetadata|nitroBeacon|nitroCachedPage|NITROPACK_STATE/.test(m) ? '' : m);
  html = html.replace(/\snitro-exclude(?=[\s>=])/g, '');
  return html;
}

// Local references that must resolve inside the build.
function refsOf(text) {
  const out = new Set();
  for (const m of text.matchAll(/(?:src|href)=["'](\/(?!\/)[^"'#?]*)/gi)) out.add(m[1]);
  for (const m of text.matchAll(/url\(\s*["']?(\/(?!\/)[^"')?#]*)/gi)) out.add(m[1]);
  return out;
}

function main() {
  if (!fs.existsSync(SRC)) { console.error('mirror/maveric-systems.com not found'); process.exit(1); }
  if (!checkOnly) {
    fs.rmSync(DIST, { recursive: true, force: true });
    fs.mkdirSync(DIST, { recursive: true });
  }
  const root = SRC; // existence is checked against the source so write order does not matter
  const files = walk(SRC).filter((f) => !SKIP_FILE.test(f) && !SKIP_DIR.test(f));
  let pages = 0, linked = 0, shrunk = 0;
  const missing = new Map();
  const exists = (p) => {
    const d = decodeURIComponent(p);
    if (d.startsWith('/_ext/')) return fs.existsSync(path.join(SRC_EXT, d.slice(6)));
    const f = path.join(root, d);
    return fs.existsSync(f) && (fs.statSync(f).isFile() || fs.existsSync(path.join(f, 'index.html')));
  };

  for (const rel of files) {
    const from = path.join(SRC, rel);
    const to = path.join(DIST, rel);
    let html = null;
    if (/\.html$/i.test(rel)) {
      const raw = fs.readFileSync(from, 'utf8');
      html = checkOnly ? raw : cleanHtml(raw);
      pages++;
      shrunk += raw.length - html.length;
      for (const r of refsOf(html)) if (!exists(r)) {
        if (!missing.has(r)) missing.set(r, []);
        missing.get(r).push(rel);
      }
    }
    if (checkOnly) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (html !== null) fs.writeFileSync(to, html);
    else { try { fs.linkSync(from, to); linked++; } catch { fs.copyFileSync(from, to); } }
  }

  // Self-hosted fonts / icon CSS captured from CDNs live next to the site so dist/ stands alone.
  if (!checkOnly && fs.existsSync(SRC_EXT)) {
    for (const rel of walk(SRC_EXT)) {
      const to = path.join(DIST, '_ext', rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      try { fs.linkSync(path.join(SRC_EXT, rel), to); linked++; } catch { fs.copyFileSync(path.join(SRC_EXT, rel), to); }
    }
  }

  // Hand-built pages from static/ (breach demos etc.) ship with the build
  const SP = path.join(__dirname, '..', 'static');
  if (!checkOnly && fs.existsSync(SP)) for (const f of fs.readdirSync(SP)) fs.copyFileSync(path.join(SP, f), path.join(DIST, f));
  // Netlify/Cloudflare-style redirects so a plain static host behaves like the original site
  const rf = path.join(__dirname, '..', 'redirects.json');
  if (!checkOnly && fs.existsSync(rf)) {
    const r = JSON.parse(fs.readFileSync(rf, 'utf8'));
    fs.writeFileSync(path.join(DIST, '_redirects'), Object.entries(r).map(([a, b]) => `${a} ${b} 301`).join('\n') + '\n');
  }
  console.log(`${checkOnly ? 'checked' : 'built'} ${pages} pages, ${linked} files linked, ${(shrunk / 1e6).toFixed(1)} MB of markup removed`);
  const list = [...missing.entries()].sort((a, b) => b[1].length - a[1].length);
  console.log(`${list.length} distinct local references do not resolve`);
  for (const [r, pgs] of list.slice(0, 40)) console.log(`  ${r}  (${pgs.length} pages, e.g. ${pgs[0]})`);
  fs.writeFileSync(path.join(__dirname, '..', 'dist-missing.json'), JSON.stringify(Object.fromEntries(list), null, 1));
}
main();
