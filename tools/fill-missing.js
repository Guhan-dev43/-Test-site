// Downloads site assets that pages reference but the capture lacks (listed by tools/build-static.js
// in dist-missing.json) from the original site into mirror/, once. Then rebuild with build-static.
// Usage: node tools/fill-missing.js
const fs = require('fs');
const path = require('path');
const SITE = path.join(__dirname, '..', 'mirror', 'maveric-systems.com');
const missing = Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'dist-missing.json'), 'utf8')))
  .filter((r) => /^\/(wp-content|wp-includes|temenos)\/.+\.[a-z0-9]{2,5}$/i.test(r));
let i = 0, got = 0, fail = [];
async function one(r) {
  const file = path.join(SITE, decodeURIComponent(r));
  if (!file.startsWith(SITE) || fs.existsSync(file)) return;
  const res = await fetch('https://maveric-systems.com' + encodeURI(decodeURIComponent(r)), { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) { fail.push(`${res.status} ${r}`); return; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  got++;
}
(async () => {
  await Promise.all(Array.from({ length: 8 }, async () => { while (i < missing.length) { const r = missing[i++]; try { await one(r); } catch (e) { fail.push(`err ${r} ${e.message}`); } } }));
  console.log(`fetched ${got} of ${missing.length}; ${fail.length} unavailable`);
  fail.forEach((f) => console.log('  ' + f));
})();
