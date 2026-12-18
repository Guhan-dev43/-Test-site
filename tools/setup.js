// One-time setup for a fresh clone: downloads the site from maveric-systems.com and builds dist/.
//   1 fetch-pages   download the HTML pages into mirror/
//   2 localize      download the assets they reference and strip trackers
//   3 build-static  write dist/
//   4 fill-missing  fetch runtime-loaded assets (tools/asset-manifest.txt) and anything still missing
//   5 build-static  rebuild dist/ with those assets
// Takes a while (about 1,000 pages and 2 GB of images). Safe to re-run: files already downloaded are skipped.
// Usage: npm run setup
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const dist = path.join(__dirname, '..', 'dist', 'index.html');
if (fs.existsSync(dist) && !process.argv.includes('--force')) {
  console.log('dist/ already built. Use "npm run setup -- --force" to rebuild it.');
  process.exit(0);
}
for (const step of ['fetch-pages', 'localize', 'build-static', 'fill-missing', 'build-static']) {
  console.log(`\n=== ${step} ===`);
  const r = spawnSync(process.execPath, [path.join(__dirname, step + '.js')], { stdio: 'inherit' });
  if (r.status !== 0) { console.error(`${step} failed (exit ${r.status}). Fix the error and run "npm run setup" again; finished work is kept.`); process.exit(r.status || 1); }
}
console.log('\nDone. Start the site with: npm start  (http://localhost:3100)');
