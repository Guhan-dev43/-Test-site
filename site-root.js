// Which folder the server serves: the clean static build (dist/) when present, else the raw capture.
const fs = require('fs');
const path = require('path');
const dist = path.join(__dirname, 'dist');
const useDist = fs.existsSync(path.join(dist, 'index.html')) && process.env.SITE_SOURCE !== 'mirror';
const ROOT = useDist ? dist : path.join(__dirname, 'mirror', 'maveric-systems.com');
if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.warn('\n[site] No site files found: only the pages in static/ will load.\n[site] Run "npm run setup" once to download and build the site.\n');
}
module.exports = { useDist, ROOT };
