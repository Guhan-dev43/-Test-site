// Lists every distinct <form> across the mirrored pages, grouped by form id/type.
// Usage: node tools/inventory-forms.js
const fs = require('fs');
const path = require('path');
const SITE = path.join(__dirname, '..', 'mirror', 'maveric-systems.com');

function* pages(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'wp-content' && e.name !== 'wp-includes' && e.name !== 'wp-admin') yield* pages(f); }
    else if (e.name === 'index.html') yield f;
  }
}

const groups = new Map();
let pageCount = 0;
for (const f of pages(SITE)) {
  pageCount++;
  const html = fs.readFileSync(f, 'utf8');
  const url = '/' + path.relative(SITE, path.dirname(f)).replace(/\\/g, '/');
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const attrs = m[1], body = m[2];
    const id = (attrs.match(/\bid="([^"]*)"/) || [])[1] || '';
    const cls = (attrs.match(/\bclass="([^"]*)"/) || [])[1] || '';
    const method = ((attrs.match(/\bmethod="([^"]*)"/i) || [])[1] || 'get').toLowerCase();
    const action = (attrs.match(/\baction="([^"]*)"/) || [])[1] || '';
    const enctype = (attrs.match(/\benctype="([^"]*)"/) || [])[1] || '';
    let kind = 'other';
    let key;
    if (/wpforms-form/.test(cls)) { kind = 'wpforms'; key = 'wpforms:' + ((id.match(/wpforms-form-(\d+)/) || [])[1] || (body.match(/name="wpforms\[id\]"\s+value="(\d+)"/) || [])[1] || id); }
    else if (/wpcf7-form/.test(cls)) { kind = 'cf7'; key = 'cf7:' + ((body.match(/name="_wpcf7"\s+value="(\d+)"/) || [])[1] || '?'); }
    else if (/search/.test(cls + id + action) || /name="s"/.test(body)) { kind = 'search'; key = 'search'; }
    else if (/mc4wp|mailchimp/.test(cls + id)) { kind = 'mc4wp'; key = 'mc4wp:' + id; }
    else key = `other:${method}:${id || cls.slice(0, 40)}:${action.slice(0, 40)}`;
    const names = [...body.matchAll(/<(?:input|select|textarea)\b[^>]*\bname="([^"]+)"[^>]*>/gi)].map((x) => x[1]).filter((n) => !/^(_|wpforms\[(id|nonce|post_id|author|entry_id)\]|wpforms\[hp\]|wpf-temp)/.test(n));
    const hasFile = /type="file"/i.test(body) || /multipart/.test(enctype);
    if (!groups.has(key)) groups.set(key, { key, kind, method, action, enctype, hasFile, fields: names.slice(0, 14), pages: [] });
    groups.get(key).pages.push(url);
  }
}

// ---- schema: required / email fields per form id (first occurrence), used by server.js ----
const schema = { cf7: {}, wpforms: {} };
function fieldInfo(body) {
  const required = new Set(), emails = new Set();
  for (const t of body.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)) {
    const a = t[2];
    const name = ((a.match(/\bname="([^"]+)"/) || [])[1] || '').replace(/\[\]$/, '');
    if (!name || /^(_|wpforms\[(id|nonce|post_id|author|entry_id|hp|recaptcha|time_token)\]|wpf-temp|page_|url_|asj_|pum_)/.test(name)) continue;
    if (/type="(hidden|submit|button|file)"/i.test(a)) continue;
    if (/aria-required="true"|\srequired(\s|=|\/|$)|wpforms-field-required|wpcf7-validates-as-required/.test(a)) required.add(name);
    if (/type="email"|wpcf7-validates-as-email/.test(a)) emails.add(name);
  }
  return { required: [...required], emails: [...emails] };
}
// WPForms field id -> { type, label } from the field containers, e.g.
//   <div id="wpforms-256305-field_12-container" class="wpforms-field wpforms-field-phone ...">
//     <label class="wpforms-field-label" ...>Phone Number <span ...>*</span></label>
function wpFields(body) {
  const fields = {};
  const re = /<div id="wpforms-\d+-field_(\d+)-container" class="wpforms-field wpforms-field-([a-z-]+)[^"]*"([\s\S]*?)(?=<div id="wpforms-\d+-field_\d+-container"|$)/g;
  for (const m of body.matchAll(re)) {
    const label = (m[3].match(/<label class="wpforms-field-label[^"]*"[^>]*>([\s\S]*?)<\/label>/) || [])[1] || '';
    fields[m[1]] = { type: m[2], label: label.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/\*$/, '').trim() };
  }
  return fields;
}

const firstPage = {}; // form key -> first page path it appears on
for (const f of pages(SITE)) {
  const html = fs.readFileSync(f, 'utf8');
  const pagePath = '/' + path.relative(SITE, path.dirname(f)).replace(/\\/g, '/');
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const cls = (m[1].match(/\bclass="([^"]*)"/) || [])[1] || '';
    const body = m[2];
    if (/wpforms-form/.test(cls)) {
      const id = (body.match(/name="wpforms\[id\]"\s+value="(\d+)"/) || [])[1];
      if (id && !schema.wpforms[id]) { schema.wpforms[id] = { ...fieldInfo(body), fields: wpFields(body) }; firstPage['wpforms:' + id] = pagePath; }
    } else if (/wpcf7-form/.test(cls)) {
      const id = (body.match(/name="_wpcf7"\s+value="(\d+)"/) || [])[1];
      if (id && !schema.cf7[id]) { schema.cf7[id] = fieldInfo(body); firstPage['cf7:' + id] = pagePath; }
    }
  }
}
for (const [k, v] of Object.entries(firstPage)) { const [p, id] = k.split(':'); schema[p][id].page = v; }
fs.mkdirSync(path.join(__dirname, '..', 'data'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'data', 'forms-schema.json'), JSON.stringify(schema, null, 1));

// ---- smallest set of pages that contains every distinct (non-search) form ----
const formKeys = [...groups.keys()].filter((k) => k !== 'search');
const uncovered = new Set(formKeys);
const pageForms = new Map();
for (const g of groups.values()) for (const p of new Set(g.pages)) { if (g.key === 'search') continue; (pageForms.get(p) || pageForms.set(p, new Set()).get(p)).add(g.key); }
const cover = [];
while (uncovered.size) {
  let best = null, bestN = 0;
  for (const [p, set] of pageForms) { let n = 0; for (const k of set) if (uncovered.has(k)) n++; if (n > bestN) { best = p; bestN = n; } }
  if (!best) break;
  const keys = [...pageForms.get(best)].filter((k) => uncovered.has(k));
  keys.forEach((k) => uncovered.delete(k));
  cover.push({ page: best, forms: keys });
}
fs.writeFileSync(path.join(__dirname, '..', 'forms-cover.json'), JSON.stringify(cover, null, 1));
console.log(`\nschema: ${Object.keys(schema.cf7).length} CF7 + ${Object.keys(schema.wpforms).length} WPForms forms`);
console.log(`test cover: ${cover.length} pages contain all ${formKeys.length} forms`);

const out = [...groups.values()].sort((a, b) => b.pages.length - a.pages.length);
console.log(`${pageCount} pages scanned, ${out.length} distinct forms\n`);
for (const g of out) {
  console.log(`${g.key}  [${g.method.toUpperCase()}${g.hasFile ? ' +file' : ''}]  on ${g.pages.length} page(s), e.g. ${g.pages[0]}`);
  console.log(`   action=${g.action || '(self)'}  fields: ${g.fields.join(', ')}`);
}
fs.writeFileSync(path.join(__dirname, '..', 'forms-inventory.json'), JSON.stringify(out, null, 1));
