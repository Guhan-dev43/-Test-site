// Downloads site assets that pages reference but the capture lacks (listed by tools/build-static.js
// in dist-missing.json) from the original site into mirror/, once. Then rebuild with build-static.
// Also fetches every path listed in tools/asset-manifest.txt (assets that scripts load at runtime and
// that a static scan of the pages cannot find). Optional argument: a different manifest file.
// Usage: node tools/fill-missing.js [manifest.txt]
const fs = require('fs');
const path = require('path');
const SITE = path.join(__dirname, '..', 'mirror', 'maveric-systems.com');
const MISSING_JSON = path.join(__dirname, '..', 'dist-missing.json');
const fromScan = fs.existsSync(MISSING_JSON) ? Object.keys(JSON.parse(fs.readFileSync(MISSING_JSON, 'utf8'))) : [];
const manifestFile = process.argv[2] || path.join(__dirname, 'asset-manifest.txt');
const fromManifest = fs.existsSync(manifestFile) ? fs.readFileSync(manifestFile, 'utf8').split('\n').filter(Boolean) : [];
const missing = [...new Set([...fromScan, ...fromManifest])]
  .filter((r) => /^\/(wp-content|wp-includes|temenos|SuccessStoriesPDF)\/.+\.[a-z0-9]{2,5}$/i.test(r));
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
