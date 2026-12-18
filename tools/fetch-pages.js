// Downloads the site's pages into the mirror.
//  - seeds from the sitemaps listed in robots.txt / sitemap_index.xml
//  - follows internal links found on fetched pages (up to MAX_PAGES)
//  - skips paths disallowed by robots.txt
// Run tools/localize.js afterwards to pull assets and strip trackers.
// Usage: node tools/fetch-pages.js
const fs = require('fs');
const path = require('path');

const SITE = path.join(__dirname, '..', 'mirror', 'maveric-systems.com');
const ORIGIN = 'https://maveric-systems.com';
const MAX_PAGES = Number(process.env.MAX_PAGES || 1500);
const DELAY = Number(process.env.DELAY_MS || 300);
const UA = { 'User-Agent': 'Mozilla/5.0' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const get = async (p) => {
  const r = await fetch(p.startsWith('http') ? p : ORIGIN + p, { headers: UA, redirect: 'follow' });
  return r;
};

const toPath = (u) => {
  let h = u.trim().replace(/^https?:\/\/(www\.)?maveric-systems\.com/, '');
  if (!h.startsWith('/') || h.startsWith('//')) return null;
  h = h.split('#')[0].split('?')[0];
  if (/\s|%20/.test(h)) return null; // malformed hrefs (stray whitespace) create junk folders
  if (/\.(pdf|png|jpe?g|webp|svg|css|js|zip|xml|xsl|mp4|mp3|gif|ico|woff2?|docx?|xlsx?|pptx?)$/i.test(h)) return null;
  if (/^\/(wp-|feed|xmlrpc|cdn-cgi)/.test(h) || /\/feed\/?$/.test(h)) return null;
  return h || '/';
};

(async () => {
  // robots.txt Disallow rules for User-agent: *
  const robots = await (await get('/robots.txt')).text();
  const disallow = [...robots.matchAll(/^Disallow:\s*(\S+)/gim)].map((m) => m[1]);
  const allowed = (p) => !disallow.some((d) => p.startsWith(d));

  // sitemaps
  const maps = new Set([ORIGIN + '/sitemap_index.xml', ...[...robots.matchAll(/^Sitemap:\s*(\S+)/gim)].map((m) => m[1])]);
  const queue = [];
  const seen = new Set(['/']);
  const add = (p) => { if (p && !seen.has(p) && allowed(p)) { seen.add(p); queue.push(p); } };

  for (const m of maps) { // live Set iteration: sub-sitemaps added below are visited too
    const txt = await (await get(m)).text();
    for (const loc of txt.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const u = loc[1].trim();
      if (/\.xml$/.test(u)) maps.add(u); else add(toPath(u));
    }
  }
  // maps added while iterating the Set are visited too (Set iteration is live)
  queue.unshift('/'); // the home page is not in the sitemaps; 'seen' already holds it so add() would skip it
  console.log(`seeded ${queue.length} pages from ${maps.size} sitemaps`);

  let done = 0, saved = 0, failed = 0, active = 0;
  const CONCURRENCY = Number(process.env.CONCURRENCY || 3);

  async function worker() {
    while (true) {
      if (done >= MAX_PAGES) return;
      const p = queue.shift();
      if (!p) {
        if (active === 0) return;           // nothing queued and nobody can add more
        await sleep(200); continue;          // another worker may still discover links
      }
      done++; active++;
      try {
        const dir = path.join(SITE, p);
        const file = path.join(dir, 'index.html');
        let html;
        if (fs.existsSync(file)) {
          html = fs.readFileSync(file, 'utf8');
        } else {
          const r = await fetch(ORIGIN + p, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(60000) });
          if (!r.ok || !/text\/html/.test(r.headers.get('content-type') || '')) { console.log('skip', r.status, p); failed++; continue; }
          html = await r.text();
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(file, html);
          saved++;
          if (saved % 25 === 0) console.log(`saved ${saved} (queue ${queue.length})`);
          await sleep(DELAY);
        }
        for (const m of html.matchAll(/href="([^"]+)"/g)) add(toPath(m[1]));
      } catch (e) { console.log('fail', p, e.message); failed++; }
      finally { active--; }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`done: ${saved} new pages saved, ${failed} skipped/failed, ${queue.length} left in queue`);
})();
