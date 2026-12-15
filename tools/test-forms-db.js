// Posts one realistic submission to every known form (6 CF7 + 91 WPForms) the way the site's JS does,
// then checks the rows that landed in PostgreSQL.  Test rows are tagged with a marker and removed
// afterwards unless --keep is given.
//   node tools/test-forms-db.js [--keep]
const { pool, schema } = require('../db');
const BASE = process.env.BASE || 'http://localhost:3100';
const MARK = 'dbtest-' + Date.now();
const keep = process.argv.includes('--keep');

function wpBody(id, form) {
  const fd = new FormData();
  fd.set('action', 'wpforms_submit');
  fd.set('wpforms[id]', id);
  fd.set('wpforms[recaptcha]', 'local-dev-token');
  fd.set('page_url', form.page ? form.page + '/' : '/');
  fd.set('page_title', `${MARK} ${form.page || ''}`);
  fd.set('url_referer', 'https://www.example.com/search');
  for (const [fid, m] of Object.entries(form.fields || {})) {
    const k = `wpforms[fields][${fid}]`;
    switch (m.type) {
      // "simple" name fields are one input (listed as required under the bare key); others are first + last
      case 'name':
        if ((form.required || []).includes(k) || !(form.required || []).some((r) => r.startsWith(k + '['))) fd.set(k, 'Test Person');
        else { fd.set(k + '[first]', 'Test'); fd.set(k + '[last]', 'Person'); }
        break;
      case 'email': fd.set(k, `test.person@${MARK}.example.com`); break;
      case 'phone': fd.set(k, '+44 20 7946 0123'); break;
      case 'textarea': fd.set(k, 'Please call me about a test enquiry.'); break;
      case 'checkbox': fd.append(k + '[]', /privacy|consent|gdpr|terms|policy/i.test(m.label) ? 'I consent to the Privacy Policy' : 'Option A'); break;
      case 'radio': fd.set(k, 'Other Inquiries'); break;
      case 'number': fd.set(k, '3'); break;
      // the site's upload widget posts a hidden JSON value (wpforms_<form>_<field>) for each uploaded file
      case 'file-upload': fd.set(`wpforms_${id}_${fid}`, JSON.stringify([{ name: 'resume.pdf', size: 1234 }])); break;
      case 'hidden': case 'layout': case 'content': break;
      default: fd.set(k, /country|location/i.test(m.label) ? 'United Kingdom' : /company|organi/i.test(m.label) ? 'Test Bank Ltd' : /designation|job|title/i.test(m.label) ? 'Test Manager' : 'Test');
    }
  }
  return fd;
}
function cf7Body(id) {
  const fd = new FormData();
  const s = schema.cf7[id];
  fd.set('_wpcf7', id); fd.set('_wpcf7_unit_tag', `wpcf7-f${id}-o1`);
  for (const f of s.required) {
    fd.set(f, /mail/i.test(f) ? `test.person@${MARK}.example.com` : /phone/i.test(f) ? '+44 20 7946 0123' : /company/i.test(f) ? 'Test Bank Ltd' : /country/i.test(f) ? 'United Kingdom' : /title/i.test(f) ? 'Test Manager' : 'Test Person');
  }
  fd.set('acceptance-129', '1');
  return fd;
}

(async () => {
  const results = [];
  for (const [id, f] of Object.entries(schema.wpforms)) {
    const r = await fetch(`${BASE}/wp-admin/admin-ajax.php`, { method: 'POST', body: wpBody(id, f) });
    const j = await r.json().catch(() => ({}));
    results.push({ form: `wpforms:${id}`, ok: !!j.success, errors: j.success ? null : `HTTP ${r.status} ${(JSON.stringify(j) || '').slice(0, 160)}` });
  }
  for (const id of Object.keys(schema.cf7)) {
    const r = await fetch(`${BASE}/wp-json/contact-form-7/v1/contact-forms/${id}/feedback`, { method: 'POST', body: cf7Body(id) });
    const j = await r.json().catch(() => ({}));
    results.push({ form: `cf7:${id}`, ok: j.status === 'mail_sent', errors: j.status === 'mail_sent' ? null : JSON.stringify(j).slice(0, 160) });
  }
  await new Promise((r) => setTimeout(r, 1500)); // writes are fire-and-forget on the server

  const accepted = results.filter((r) => r.ok).length;
  console.log(`HTTP: ${accepted}/${results.length} forms accepted the submission`);
  results.filter((r) => !r.ok).forEach((r) => console.log('  rejected', r.form, r.errors));

  const { rows } = await pool.query(
    `SELECT l.form_id, l.full_name, l.email, l.phone, l.company, l.job_title, l.country, l.message, l.consent_accepted, l.source_page,
            (SELECT count(*) FROM form_submissions s WHERE s.lead_id = l.id) AS subs
       FROM contact_leads l WHERE l.email LIKE $1 OR l.page_title LIKE $1 ORDER BY l.id`, [`%${MARK}%`]);
  const forms = new Set(rows.map((r) => r.form_id));
  console.log(`DB:   ${rows.length} leads stored for ${forms.size} distinct forms`);
  const missing = results.filter((r) => r.ok && !forms.has(r.form)).map((r) => r.form);
  if (missing.length) console.log('  accepted but NOT in database:', missing.join(', '));
  const stat = (k) => rows.filter((r) => r[k] != null && r[k] !== '').length;
  console.log(`      with email ${stat('email')}, name ${stat('full_name')}, phone ${stat('phone')}, company ${stat('company')}, job_title ${stat('job_title')}, country ${stat('country')}, message ${stat('message')}, consent ${rows.filter((r) => r.consent_accepted).length}`);
  const noEmail = rows.filter((r) => !r.email).map((r) => r.form_id);
  if (noEmail.length) console.log('  leads without an email column:', noEmail.slice(0, 12).join(', '), noEmail.length > 12 ? '...' : '');
  const subs = await pool.query(`SELECT count(*)::int n FROM form_submissions s JOIN contact_leads l ON l.id = s.lead_id WHERE l.email LIKE $1 OR l.page_title LIKE $1`, [`%${MARK}%`]);
  const dl = await pool.query(`SELECT count(*)::int n FROM content_downloads d JOIN contact_leads l ON l.id = d.lead_id WHERE l.email LIKE $1 OR l.page_title LIKE $1`, [`%${MARK}%`]);
  console.log(`      form_submissions ${subs.rows[0].n}, content_downloads ${dl.rows[0].n}`);

  if (!keep) {
    const del = await pool.query(`DELETE FROM contact_leads WHERE email LIKE $1 OR page_title LIKE $1`, [`%${MARK}%`]);
    console.log(`cleanup: removed ${del.rowCount} test leads (their submissions/downloads/consents cascade)`);
  }
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
