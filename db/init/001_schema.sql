-- Maveric site rebuild: where the 97 website forms (6 Contact Form 7 + 91 WPForms) store submissions.
-- One row per submission in form_submissions (raw payload kept), plus a normalised contact_leads row
-- so personal data sits in well-named columns, the way a real CRM-style table would.

CREATE TABLE form_definitions (
  form_id        text PRIMARY KEY,                 -- 'wpforms:256305' / 'cf7:55301'
  platform       text NOT NULL CHECK (platform IN ('wpforms', 'cf7')),
  form_number    integer NOT NULL,
  required_fields jsonb NOT NULL DEFAULT '[]',
  fields         jsonb NOT NULL DEFAULT '{}',      -- field id -> {type, label}
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE contact_leads (
  id             bigserial PRIMARY KEY,
  form_id        text NOT NULL REFERENCES form_definitions(form_id),
  first_name     text,
  last_name      text,
  full_name      text,
  email          text,
  phone          text,
  company        text,
  job_title      text,
  country        text,
  message        text,
  interest       text,                             -- topic / product the visitor picked
  consent_accepted boolean NOT NULL DEFAULT false,
  consent_text   text,
  source_page    text,                             -- page the form was on
  page_title     text,
  referrer_url   text,
  ip_address     text,
  user_agent     text,
  extra          jsonb NOT NULL DEFAULT '{}',      -- fields that are not part of the columns above
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_contact_leads_email ON contact_leads (lower(email));
CREATE INDEX idx_contact_leads_form ON contact_leads (form_id);

CREATE TABLE form_submissions (
  id             bigserial PRIMARY KEY,
  form_id        text NOT NULL REFERENCES form_definitions(form_id),
  lead_id        bigint REFERENCES contact_leads(id) ON DELETE CASCADE,  -- the raw payload holds the same personal data
  submitted_at   timestamptz NOT NULL DEFAULT now(),
  ip_address     text,
  user_agent     text,
  source_page    text,
  payload        jsonb NOT NULL,                   -- full posted body, as received
  attachments    jsonb NOT NULL DEFAULT '[]'       -- file name + size only, contents are not stored
);
CREATE INDEX idx_form_submissions_form ON form_submissions (form_id, submitted_at DESC);

-- Gated downloads: whitepapers, brochures, case studies, infographics, webinar recordings
CREATE TABLE content_downloads (
  id             bigserial PRIMARY KEY,
  lead_id        bigint NOT NULL REFERENCES contact_leads(id) ON DELETE CASCADE,
  content_type   text NOT NULL,                    -- whitepapers, brochures, case-studies, ...
  content_path   text NOT NULL,
  content_title  text,
  requested_at   timestamptz NOT NULL DEFAULT now()
);

-- Consent given on submission (purpose + wording shown), one row per accepted checkbox
CREATE TABLE consent_records (
  id             bigserial PRIMARY KEY,
  lead_id        bigint NOT NULL REFERENCES contact_leads(id) ON DELETE CASCADE,
  purpose        text NOT NULL,
  consent_text   text,
  accepted       boolean NOT NULL,
  ip_address     text,
  recorded_at    timestamptz NOT NULL DEFAULT now()
);
