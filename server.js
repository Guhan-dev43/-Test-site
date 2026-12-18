// Local server for the Maveric site rebuild.
// Serves the captured static site and provides stand-in endpoints for the
// forms (Contact Form 7 REST routes + WPForms POST) and the consent cookie.
const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const cookieParser = require('cookie-parser');

const PORT = process.env.PORT || 3100; // 3000 is commonly taken by other local dev servers
const { ROOT, useDist } = require('./site-root');
const DATA = path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });

const app = express();
const upload = multer();
app.disable('x-powered-by');
app.use(cookieParser());
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// ---- submissions are stored locally, one JSON line per submission ----
// Submissions go to PostgreSQL (see db.js / docker-compose.yml). If the database is not reachable
// the submission is appended to data/submissions.jsonl instead, so nothing is lost.
const db = require('./db');
function saveToFile(kind, body, req) {
  const rec = { at: new Date().toISOString(), kind, ip: req.ip, body };
  fs.appendFileSync(path.join(DATA, 'submissions.jsonl'), JSON.stringify(rec) + '\n');
}
function save(kind, body, req) {
  const { _files, ...payload } = body || {};
  db.recordSubmission(kind, payload, req, _files || []).catch((e) => {
    console.log(`[db] could not store ${kind} (${e.message}); wrote to data/submissions.jsonl instead`, (e.stack || '').split('\n')[1] || '');
    saveToFile(kind, body, req);
  });
}

require("./forms")(app, multer(), save);

// ---- First-party cookies of the original site (analytics / marketing), set as on the live site.
// Values are random but use each tool's real format. Third-party cookies (doubleclick, bing,
// clarity.ms, google.com, getnitropack.com) belong to other domains and cannot be set from here. ----
const crypto = require('crypto');
const rnd = (n) => crypto.randomInt(10 ** (n - 1), 10 ** n);
const uuid = () => crypto.randomUUID();
const DAY = 864e5;
const TRACKING_COOKIES = [
  // [name, maxAge in days (0 = session), value factory]
  ['_ga', 400, () => `GA1.1.${rnd(9)}.${Math.floor(Date.now() / 1000)}`],
  ['_ga_2GJZTVFVSR', 400, () => `GS2.1.s${Math.floor(Date.now() / 1000)}$o1$g0$t${Math.floor(Date.now() / 1000)}$j60$l0$h0`],
  ['_gcl_au', 90, () => `1.1.${rnd(9)}.${Math.floor(Date.now() / 1000)}`],
  ['_clck', 365, () => `${crypto.randomBytes(4).toString('hex').slice(0, 6)}|2|g1k|0|${rnd(4)}`],
  ['_clsk', 1, () => `${crypto.randomBytes(3).toString('hex')}|${Date.now()}|1|1|${'z.clarity.ms/collect'}`],
  ['_fuid', 400, () => Buffer.from(uuid()).toString('base64').replace(/=+$/, '')],
  ['ajs_anonymous_id', 365, () => uuid()],
  ['ajs_user_id', 365, () => uuid()],
  ['ajs_group_id', 365, () => uuid()],
];
app.use((req, res, next) => {
  if (req.method === 'GET' && (req.path === '/' || req.path.endsWith('.html') || !path.extname(req.path))) {
    for (const [name, days, make] of TRACKING_COOKIES) {
      if (req.cookies[name]) continue;
      const opts = { sameSite: 'Lax', path: '/' };
      if (days) opts.maxAge = days * DAY;
      res.cookie(name, make(), opts);
    }
  }
  next();
});

// ---- Consent cookie (replaces the CookieYes remote call) ----
app.post('/api/consent', (req, res) => {
  const { analytics = false, functional = false, performance = false, advertisement = false } = req.body || {};
  const yn = (v) => (v ? 'yes' : 'no');
  const val = `consentid:${Buffer.from(String(Date.now())).toString('base64')},consent:yes,action:yes,necessary:yes,functional:${yn(functional)},analytics:${yn(analytics)},performance:${yn(performance)},advertisement:${yn(advertisement)}`;
  res.cookie('cookieyes-consent', val, { maxAge: 365 * 864e5, sameSite: 'Lax', path: '/' });
  res.json({ ok: true });
});

// Country lookup that WPForms' phone field normally asks geo.wpforms.com for
app.get('/api/geo', (req, res) => res.json({ country_code: 'IN', country: 'India' }));

// JSONP country lookup (phone field) that normally goes to ipapi.co
app.get('/api/ipapi', (req, res) => {
  const cb = String(req.query.callback || 'cb').replace(/[^\w$.]/g, '');
  res.type('application/javascript').send(`${cb}(${JSON.stringify({ country_code: 'IN', country: 'IN' })});`);
});

// Any other POST to /(form-abandonment / user-journey beacons) is accepted and ignored
app.post('/', upload.none(), (req, res) => res.json({ success: true }));

// ---- Pull-through cache: assets missing from the capture are fetched once from the
// original site and saved under mirror/ so later requests are served locally. ----
const ORIGIN = 'https://maveric-systems.com';
const PULL = process.env.PULL_THROUGH === '1'; // off by default: dist/ is self-contained
const inflight = new Map();
app.use(async (req, res, next) => {
  if (!PULL || req.method !== 'GET') return next();
  if (!/^\/(wp-content|wp-includes|wp-admin\/js|SuccessStoriesPDF)\//.test(req.path)) return next();
  const rel = decodeURIComponent(req.path);
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || fs.existsSync(file)) return next();
  try {
    if (!inflight.has(file)) {
      inflight.set(file, (async () => {
        const r = await fetch(ORIGIN + req.path, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (!r.ok) return false;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        console.log('cached', req.path);
        return true;
      })().finally(() => inflight.delete(file)));
    }
    await inflight.get(file);
  } catch (e) { console.log('pull failed', req.path, e.message); }
  next();
});

// ---- Static site ----
if (!useDist) app.use('/_ext', express.static(path.join(__dirname, 'mirror', '_ext')));

// Old WordPress URLs that the original site 301-redirected (written by tools/build-static.js)
const REDIRECTS = fs.existsSync(path.join(__dirname, 'redirects.json')) ? require('./redirects.json') : {};
app.use((req, res, next) => (REDIRECTS[req.path.replace(/\/?$/, '/')] ? res.redirect(301, REDIRECTS[req.path.replace(/\/?$/, '/')]) : next()));
// Hand-built pages (not part of the crawl): tracked in static/, served at /<name> or /<name>.html.
// Listed before the mirror so a crawl/localize run can never overwrite them.
app.use(express.static(path.join(__dirname, 'static'), { extensions: ['html'], index: false }));
app.use(express.static(ROOT,{ extensions: ['html'], index: 'index.html' }));
app.use((req, res) => res.status(404).send(
  fs.existsSync(path.join(ROOT, 'index.html')) ? 'Not found' : 'Site files are not built yet. Run "npm run setup" in the maveric-site folder, then restart.'));

// Malformed/empty multipart beacons from the form plugins must not surface as 500s
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (req.method === 'POST' && req.path === '/') return res.json({ success: true }); // empty beacon
  console.log('request error:', req.method, req.path, err.message);
  res.status(err.status && err.status < 500 ? err.status : 400).json({ success: false, message: err.message });
});

app.listen(PORT, () => {
  console.log(`Maveric rebuild running on http://localhost:${PORT}`);
  db.syncDefinitions().then(() => console.log('[db] connected, form definitions synced'))
    .catch((e) => console.log(`[db] not reachable (${e.message}). Start it with: docker compose up -d --wait. Submissions go to data/submissions.jsonl until then.`));
});
