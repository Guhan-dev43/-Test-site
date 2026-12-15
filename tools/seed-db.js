// Fills the Maveric site database with SYNTHETIC leads so Zycato has something to discover.
// Everything here is invented: example.com addresses, fictional-range phone numbers, made-up
// companies, and documentation IP ranges (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24).
//
//   npm run seed            seeds only when contact_leads is empty
//   npm run seed -- --reset wipes the tables first, then seeds
const { pool, schema, syncDefinitions, CONTENT_SECTIONS } = require('../db');

const COUNT = Number(process.env.SEED_COUNT || 300);
let s = 20261214; // deterministic PRNG so every run gives the same data
const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

const FIRST = ['Aarav', 'Priya', 'Rohan', 'Ananya', 'Vikram', 'Meera', 'Arjun', 'Kavya', 'Sanjay', 'Neha', 'James', 'Emma', 'Oliver', 'Sophie', 'Liam', 'Chloe', 'Daniel', 'Hannah', 'Mohammed', 'Fatima', 'Omar', 'Layla', 'Wei', 'Mei', 'Hiro', 'Yuki', 'Lars', 'Ingrid', 'Pierre', 'Camille', 'Carlos', 'Lucia', 'Thabo', 'Naledi', 'Michael', 'Sarah', 'David', 'Rachel', 'Kenji', 'Aisha'];
const LAST = ['Sharma', 'Iyer', 'Nair', 'Reddy', 'Kapoor', 'Menon', 'Patel', 'Rao', 'Banerjee', 'Gupta', 'Smith', 'Taylor', 'Brown', 'Wilson', 'Evans', 'Clarke', 'Hughes', 'Khan', 'Hassan', 'Rahman', 'Chen', 'Tanaka', 'Sato', 'Larsen', 'Dubois', 'Moreau', 'Garcia', 'Silva', 'Dlamini', 'Nkosi', 'Cohen', 'Miller', 'Anderson', 'Walker', 'Lee'];
const COMPANIES = ['Northwind Bank', 'Harbour Trust', 'Crescent Capital', 'Meridian Savings', 'Atlas Mutual', 'Bluefin Credit Union', 'Summit Wealth', 'Orchid Finance', 'Lakeshore Bank', 'Quartz Payments', 'Redwood Securities', 'Silverline Bank', 'Tidewater Insurance', 'Vantage Lending', 'Willow Capital'];
const TITLES = ['Chief Information Officer', 'Head of Digital Banking', 'VP Quality Engineering', 'Director of Transformation', 'Test Manager', 'Chief Risk Officer', 'Enterprise Architect', 'Head of Core Banking', 'Product Owner - Payments', 'Compliance Lead', 'Senior Business Analyst', 'Program Manager'];
const COUNTRIES = ['India', 'United Kingdom', 'United States', 'Canada', 'Singapore', 'United Arab Emirates', 'Kuwait', 'Poland', 'Netherlands', 'Australia', 'South Africa', 'Malaysia'];
const INTERESTS = ['Temenos upgrade', 'Test automation', 'AI in fraud detection', 'Core banking modernization', 'Regulatory compliance', 'Data migration', 'Wealth management platform', 'Application rationalization'];
const MESSAGES = [
  'We are planning a Temenos upgrade next year and would like to understand your approach to regression testing.',
  'Please share more details about your test automation framework and pricing.',
  'Looking for a partner to help with data migration for our retail banking platform.',
  'Could someone from your team arrange a call about AI-led fraud detection?',
  'We would like a demo of the Prism platform for our QA organisation.',
  'Interested in your regulatory compliance assurance services for the new reporting rules.',
  'Our team attended your webinar and wants to discuss application rationalization.',
  'Please call me on {phone} to discuss a proof of concept.',
  'You can reach me at {email} or on {phone}, preferably after 3pm.',
  'For KYC onboarding automation, my customer reference for the pilot is {pan}. Please confirm the scope.',
  'Send the brochure to {email}. My colleague {first2} {last2} will join the call.',
  'We are hiring a QE lead too. My office address is {addr}.'
];
const ADDRESSES = ['14 Fictional Street, Springfield, XX1 0AA', 'Plot 12, Example Park, Bengaluru 560001', '221 Sample Avenue, Toronto, ON M0X 0X0', '8 Placeholder Road, Singapore 018000'];
const IPS = ['192.0.2.', '198.51.100.', '203.0.113.'];
const UAS = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36 [synthetic-seed]', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) Safari/605.1.15 [synthetic-seed]', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 [synthetic-seed]'];

// Fictional numbers: UK 020 7946 0xxx, US 202-555-01xx, India +91 00000 xxxxx (not allocated)
const phone = (country) => {
  if (country === 'United Kingdom') return `+44 20 7946 0${int(100, 999)}`;
  if (country === 'India') return `+91 00000 ${int(10000, 99999)}`;
  if (country === 'United States' || country === 'Canada') return `+1 202-555-01${int(10, 99)}`;
  return `+${int(200, 999)} 0${int(10000000, 99999999)}`;
};
// Documentation-style PAN (the format used in the tax department's own examples)
const pan = () => 'ABCDE' + int(1000, 9999) + 'F';
const slug = (c) => c.toLowerCase().replace(/[^a-z]+/g, '');

async function main() {
  const reset = process.argv.includes('--reset');
  await syncDefinitions();
  if (reset) await pool.query('TRUNCATE consent_records, content_downloads, form_submissions, contact_leads RESTART IDENTITY CASCADE');
  const { rows: [{ n }] } = await pool.query('SELECT count(*)::int AS n FROM contact_leads');
  if (n > 0) { console.log(`contact_leads already has ${n} rows; use --reset to reseed`); return pool.end(); }

  // forms to draw from: skip the generic site-wide popups' unknown pages, weight towards page-specific forms
  const forms = [];
  for (const [id, f] of Object.entries(schema.wpforms)) forms.push({ platform: 'wpforms', id, page: f.page || '/contact', fields: f.fields || {} });
  for (const [id, f] of Object.entries(schema.cf7)) forms.push({ platform: 'cf7', id, page: f.page || '/contact', fields: {} });

  const client = await pool.connect();
  let leads = 0, downloads = 0, consents = 0;
  try {
    await client.query('BEGIN');
    for (let i = 0; i < COUNT; i++) {
      const form = pick(forms);
      const first = pick(FIRST), last = pick(LAST), company = pick(COMPANIES), country = pick(COUNTRIES);
      const email = `${first}.${last}@${slug(company)}.example.com`.toLowerCase();
      const ph = phone(country);
      const first2 = pick(FIRST), last2 = pick(LAST);
      let message = pick(MESSAGES).replace('{phone}', ph).replace('{email}', email).replace('{pan}', pan()).replace('{first2}', first2).replace('{last2}', last2).replace('{addr}', pick(ADDRESSES));
      const when = new Date(Date.now() - int(0, 180) * 864e5 - int(0, 86399) * 1000);
      const ip = pick(IPS) + int(1, 254);
      const ua = pick(UAS);
      const page = form.page.startsWith('/') ? form.page : '/' + form.page;
      const section = page.split('/')[1];
      const consent = rnd() > 0.08;
      const lead = await client.query(
        `INSERT INTO contact_leads (form_id, first_name, last_name, full_name, email, phone, company, job_title, country, message, interest,
           consent_accepted, consent_text, source_page, page_title, referrer_url, ip_address, user_agent, extra, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING id`,
        [`${form.platform}:${form.id}`, first, last, `${first} ${last}`, email, ph, company, pick(TITLES), country, message, pick(INTERESTS),
         consent, consent ? 'I consent to the Privacy Policy and agree to be contacted.' : null, page, null, rnd() > 0.5 ? 'https://www.example.com/search?q=banking+qa' : null,
         ip, ua, JSON.stringify({}), when]
      );
      const leadId = lead.rows[0].id; leads++;
      await client.query(
        `INSERT INTO form_submissions (form_id, lead_id, submitted_at, ip_address, user_agent, source_page, payload) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [`${form.platform}:${form.id}`, leadId, when, ip, ua, page, JSON.stringify({ synthetic: true, name: `${first} ${last}`, email, phone: ph, company, message })]
      );
      if (CONTENT_SECTIONS.has(section)) { await client.query(`INSERT INTO content_downloads (lead_id, content_type, content_path, content_title, requested_at) VALUES ($1,$2,$3,$4,$5)`, [leadId, section, page, page.split('/').pop().replace(/-/g, ' '), when]); downloads++; }
      if (consent) { await client.query(`INSERT INTO consent_records (lead_id, purpose, consent_text, accepted, ip_address, recorded_at) VALUES ($1,$2,$3,true,$4,$5)`, [leadId, CONTENT_SECTIONS.has(section) ? 'content-download' : 'contact-enquiry', 'I consent to the Privacy Policy and agree to be contacted.', ip, when]); consents++; }
    }
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  console.log(`seeded ${leads} leads, ${downloads} content downloads, ${consents} consent records`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
