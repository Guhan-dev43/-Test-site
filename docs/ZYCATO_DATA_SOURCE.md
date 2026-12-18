# Maveric site rebuild as a Zycato data source

The rebuilt Maveric site stores every website form submission in PostgreSQL. Zycato's existing
**PostgreSQL** connector can scan that database for personal data, the same way it scans the
KavachSetu insurance demo.

All seeded data is synthetic: `example.com` addresses, fictional-range phone numbers, made-up
companies, and documentation IP ranges. Anything you type into a form while testing is stored too.

## 1. Start it

```bash
cd ~/zycato/maveric-site
npm install
npm run setup                   # first time only: downloads the site and builds dist/ (about 2 GB, takes a while)
docker compose up -d --wait      # PostgreSQL on 127.0.0.1:54330, container "maveric-site-db"
npm run seed                     # 300 synthetic leads (add -- --reset to wipe and reseed)
npm start                        # the site on http://localhost:3100
```

If Zycato runs in Docker (the `zycato-local` compose project), put the database on its network once:

```bash
docker network connect zycato-local_default maveric-site-db
# undo: docker network disconnect zycato-local_default maveric-site-db
```

This must be repeated if the `maveric-site-db` container is ever recreated. Checked: both
`zycato-local-app-1` and `zycato-local-temporal-worker-1` can reach `maveric-site-db:5432`.

## 2. Add it in Zycato: Data Sources, Available, PostgreSQL

| Zycato field | Value |
| --- | --- |
| Connection Scheme | `postgresql+psycopg2` (default) |
| Username | `maveric_discovery` |
| Auth Configuration Type | Basic Auth |
| Password | `maveric_demo_discovery` |
| Host and Port | `maveric-site-db:5432` when Zycato runs in Docker and the network step above is done. `127.0.0.1:54330` when an agent runs on the host. |
| Database | `maveric_site` |
| SSL Mode | `disable` |
| Ingest All Databases | off |

`maveric_discovery` is a **read-only** account (SELECT on every table, no write rights).
Optional filters: leave the schema filter at its default; the data is all in schema `public`.

The demo credentials are committed on purpose. Do not reuse them anywhere else. Override with
`MAVERIC_DB_APP_PASSWORD`, `MAVERIC_DB_DISCOVERY_PASSWORD` and `MAVERIC_DB_PORT` (see `docker-compose.yml`)
before the first `docker compose up`.

## 3. What Zycato should find

| Table | Rows (after seeding) | Personal data |
| --- | --- | --- |
| `contact_leads` | 300 | `first_name`, `last_name`, `full_name`, `email`, `phone`, `company`, `job_title`, `country`, `message`, `ip_address`, `user_agent` |
| `form_submissions` | 300 | `ip_address`, `user_agent`, and the full posted form in `payload` (JSON: name, email, phone, company, message) |
| `consent_records` | ~277 | `ip_address`, consent wording, purpose, timestamp |
| `content_downloads` | a few | link between a lead and a whitepaper, brochure, case study or webinar they requested |
| `form_definitions` | 97 | no personal data: the 97 forms (6 Contact Form 7, 91 WPForms), their required fields and labels |

Planted free-text personal data in `contact_leads.message` (roughly 1 in 4 messages): a phone number,
an email address, a name of a colleague, a postal address, and a PAN-format tax id (`ABCDE####F`, the
format used in documentation examples). A good scan should classify these inside the free text, not only in the
named columns.

Processing activities this models: contact enquiry, gated content download (consent captured with
IP and wording), job application (CV upload recorded as file name and size only).

## 4. Check it yourself

```bash
PGPASSWORD=maveric_demo_discovery psql -h 127.0.0.1 -p 54330 -U maveric_discovery -d maveric_site \
  -c "select count(*) from contact_leads" \
  -c "select form_id, full_name, email, phone, company from contact_leads order by id desc limit 5"
```

Submit any form on http://localhost:3100 (for example `/reach-us/`) and the new row appears at once with
your own IP address, so you can watch a live record arrive in Zycato after a rescan.

`node tools/test-forms-db.js` posts one submission to each of the 97 forms and verifies that each one lands in
the database, then removes its test rows.

## 5. Notes and limits

- If the database is down, the site still accepts forms and writes them to `data/submissions.jsonl`
  instead, and logs `[db] could not store ...`. Start the database again and re-post if you need them in SQL.
- Uploaded files are not stored: only file name and size are kept in `form_submissions.attachments`.
- Nothing is emailed or sent to any third party. The original site's analytics, CRM and reCAPTCHA calls are removed.
- The database port is bound to localhost only. The Docker network link is what lets Zycato's containers reach it.

## Static build

The site files are not in git (about 2 GB). A fresh clone runs `npm run setup` once, which downloads the pages and images from maveric-systems.com and builds `dist/`. `npm start` serves `dist/` (a clean static copy of the capture) when it exists, otherwise `mirror/`.

```bash
node tools/build-static.js      # mirror/ -> dist/ (hardlinks assets, strips WordPress/NitroPack leftovers)
node tools/fill-missing.js      # one-time: fetch assets the capture lacks, then rebuild
```

`dist/` is plain HTML/CSS/JS and can be hosted on any static host (it includes a `_redirects` file).
Only the form endpoints (`/wp-json/contact-form-7/...`, `/wp-admin/admin-ajax.php`, WPForms posts) need the Node server.
Hand-built pages in `static/` are copied into `dist/` by the build.
