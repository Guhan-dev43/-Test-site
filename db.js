// Stores form submissions in PostgreSQL so Zycato can scan them as a data source.
// recordSubmission() maps one posted form body into contact_leads + form_submissions
// (+ content_downloads and consent_records). If the database is unreachable the caller
// falls back to data/submissions.jsonl, so a form post is never lost.
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const SCHEMA_FILE = path.join(__dirname, 'data', 'forms-schema.json');
const schema = fs.existsSync(SCHEMA_FILE) ? JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8')) : { cf7: {}, wpforms: {} };

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://maveric_app:maveric_demo_app@127.0.0.1:54330/maveric_site',
  max: 5,
  connectionTimeoutMillis: 3000
});
pool.on('error', (e) => console.log('[db] idle client error:', e.message));

const CONTENT_SECTIONS = new Set(['whitepapers', 'brochures', 'case-studies', 'case_studies', 'infographic', 'webinar', 'podcast']);

const clean = (v) => {
  if (v == null) return null;
  if (Array.isArray(v)) v = v.filter((x) => x != null && String(x).trim() !== '').join(', ');
  else if (typeof v === 'object') v = Object.values(v).filter((x) => x != null && String(x).trim() !== '').join(' ');
  v = String(v).replace(/<[^>]+>/g, '').trim();
  return v === '' ? null : v;
};

// ---- map a posted body onto the contact_leads columns ----
function normalise(platform, id, body) {
  const lead = { first_name: null, last_name: null, full_name: null, email: null, phone: null, company: null, job_title: null, country: null, message: null, interest: null, consent_accepted: false, consent_text: null, extra: {} };
  const byLabel = (label, value) => {
    const l = (label || '').toLowerCase();
    if (/first name/.test(l)) lead.first_name ||= value;
    else if (/last name|surname/.test(l)) lead.last_name ||= value;
    else if (/company|organi[sz]ation|employer/.test(l)) lead.company ||= value;
    else if (/designation|job title|\brole\b|position/.test(l)) lead.job_title ||= value;
    else if (/country|location/.test(l)) lead.country ||= value;
    else if (/inquiry|interest|topic|service|subject/.test(l)) lead.interest ||= value;
    else if (/message|description|write to us|comment|query|brief/.test(l)) lead.message ||= value;
    else if (/name/.test(l)) lead.full_name ||= value;
    else return false;
    return true;
  };

  if (platform === 'wpforms') {
    const fields = (body.wpforms && body.wpforms.fields) || {};
    const meta = (schema.wpforms[id] && schema.wpforms[id].fields) || {};
    // The body parser gives a sparse array (holes where a field id is unused); Object.entries skips the holes
    const entries = Object.entries(fields);
    for (const [fid, raw] of entries) {
      if (raw == null) continue;
      const m = meta[fid] || { type: 'text', label: '' };
      if (['hidden', 'layout', 'content', 'html', 'divider', 'pagebreak'].includes(m.type)) continue;
      if (m.type === 'name' && raw && typeof raw === 'object' && !Array.isArray(raw)) {
        lead.first_name ||= clean(raw.first); lead.last_name ||= clean(raw.last); continue;
      }
      const v = clean(raw);
      if (v == null) continue;
      if (m.type === 'email') { lead.email ||= v; continue; }
      if (m.type === 'phone') { lead.phone ||= v; continue; }
      if (m.type === 'checkbox' && /privacy|consent|gdpr|terms|agree|policy/i.test(m.label + ' ' + v)) { lead.consent_accepted = true; lead.consent_text ||= v; continue; }
      if (m.type === 'file-upload') continue; // names/sizes are recorded in form_submissions.attachments
      if (byLabel(m.label, v)) continue;
      if (m.type === 'textarea') { lead.message ||= v; continue; }
      if (m.type === 'name') { lead.full_name ||= v; continue; }
      lead.extra[m.label || `field_${fid}`] = v;
    }
  } else {
    for (const [name, raw] of Object.entries(body)) {
      if (name.startsWith('_') || /^(asj_input|pum_form_popup_id)$/.test(name)) continue;
      const v = clean(raw);
      if (v == null) continue;
      if (/email/i.test(name)) lead.email ||= v;
      else if (/^acceptance/i.test(name)) { lead.consent_accepted = true; lead.consent_text ||= v; }
      else if (/phone|mobile|tel/i.test(name)) lead.phone ||= v;
      else if (/name/i.test(name) && !/company/i.test(name)) lead.full_name ||= v;
      else if (!byLabel(name.replace(/[-_]/g, ' '), v)) lead.extra[name] = v;
    }
  }
  if (!lead.full_name && (lead.first_name || lead.last_name)) lead.full_name = [lead.first_name, lead.last_name].filter(Boolean).join(' ');
  if (lead.full_name && !lead.first_name) { const p = lead.full_name.split(/\s+/); lead.first_name = p[0]; lead.last_name = p.slice(1).join(' ') || null; }
  return lead;
}

const ip = (req) => (req.ip || '').replace(/^::ffff:/, '') || null;

function sourcePage(platform, body, req) {
  const u = body.page_url || body.url_referer || req.get('referer') || '';
  try { return new URL(u, 'http://x').pathname; } catch { return null; }
}

async function upsertDefinition(client, platform, id) {
  const s = schema[platform][id] || { required: [], fields: {} };
  await client.query(
    `INSERT INTO form_definitions (form_id, platform, form_number, required_fields, fields)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT (form_id) DO NOTHING`,
    [`${platform}:${id}`, platform, Number(id), JSON.stringify(s.required || []), JSON.stringify(s.fields || {})]
  );
}

// kind: 'cf7:55301' | 'wpforms:256305'.  files: [{field,name,size}]
async function recordSubmission(kind, body, req, files = []) {
  const [platform, id] = kind.split(':');
  if (!['cf7', 'wpforms'].includes(platform) || !/^\d+$/.test(id || '')) throw new Error('unsupported form kind ' + kind);
  const formId = `${platform}:${id}`;
  const lead = normalise(platform, id, body);
  const page = sourcePage(platform, body, req);
  const pageTitle = clean(body.page_title);
  const referrer = clean(body.url_referer);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await upsertDefinition(client, platform, id);
    const l = await client.query(
      `INSERT INTO contact_leads (form_id, first_name, last_name, full_name, email, phone, company, job_title, country, message, interest,
         consent_accepted, consent_text, source_page, page_title, referrer_url, ip_address, user_agent, extra)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
      [formId, lead.first_name, lead.last_name, lead.full_name, lead.email, lead.phone, lead.company, lead.job_title, lead.country, lead.message, lead.interest,
       lead.consent_accepted, lead.consent_text, page, pageTitle, referrer, ip(req), req.get('user-agent') || null, JSON.stringify(lead.extra)]
    );
    const leadId = l.rows[0].id;
    await client.query(
      `INSERT INTO form_submissions (form_id, lead_id, ip_address, user_agent, source_page, payload, attachments)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [formId, leadId, ip(req), req.get('user-agent') || null, page, JSON.stringify(body), JSON.stringify(files)]
    );
    const section = (page || '').split('/')[1];
    if (CONTENT_SECTIONS.has(section)) {
      await client.query(`INSERT INTO content_downloads (lead_id, content_type, content_path, content_title) VALUES ($1,$2,$3,$4)`, [leadId, section, page, pageTitle]);
    }
    if (lead.consent_accepted) {
      await client.query(
        `INSERT INTO consent_records (lead_id, purpose, consent_text, accepted, ip_address) VALUES ($1,$2,$3,true,$4)`,
        [leadId, CONTENT_SECTIONS.has(section) ? 'content-download' : 'contact-enquiry', lead.consent_text, ip(req)]
      );
    }
    await client.query('COMMIT');
    return leadId;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// Make sure every known form has a definition row (used by the seed script and at server start)
async function syncDefinitions() {
  const client = await pool.connect();
  try {
    for (const platform of ['cf7', 'wpforms']) for (const id of Object.keys(schema[platform])) await upsertDefinition(client, platform, id);
  } finally { client.release(); }
}

module.exports = { pool, schema, normalise, recordSubmission, syncDefinitions, CONTENT_SECTIONS };
