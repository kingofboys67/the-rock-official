-- ============================================================================
-- Dwayne "The Rock" Johnson Official Website (dwaynejohnsonofficial.com)
-- Admin Command Center PostgreSQL Schema (Supabase / Neon / Vercel Postgres)
-- Safe to run multiple times (idempotent IF NOT EXISTS & ALTER migrations).
-- ============================================================================

-- 1. Fan Club Members CRM (with Compulsory Phone + Live Signup Geolocation)
CREATE TABLE IF NOT EXISTS members (
  id                BIGSERIAL PRIMARY KEY,
  member_code       VARCHAR(40) UNIQUE NOT NULL,
  full_name         VARCHAR(120) NOT NULL,
  email             VARCHAR(180) NOT NULL,
  phone             VARCHAR(50) NOT NULL DEFAULT '',
  age               INTEGER DEFAULT NULL,
  country           VARCHAR(100) DEFAULT '',
  selected_country  VARCHAR(100) DEFAULT '',
  signup_city       VARCHAR(100) DEFAULT '',
  signup_region     VARCHAR(100) DEFAULT '',
  signup_country    VARCHAR(80) DEFAULT '',
  device_type       VARCHAR(20) DEFAULT 'Desktop',
  referrer          VARCHAR(255) DEFAULT 'Direct',
  instagram         VARCHAR(80) DEFAULT '',
  favorite_movie    VARCHAR(160) DEFAULT '',
  card_style        VARCHAR(40) DEFAULT 'volt',
  note              TEXT DEFAULT '',
  status            VARCHAR(20) NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active', 'vip', 'pending', 'spam')),
  admin_notes       TEXT DEFAULT '',
  ip_country        VARCHAR(80) DEFAULT '',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Safe forward-migrations if upgrading an existing `members` table
ALTER TABLE members ADD COLUMN IF NOT EXISTS age              INTEGER DEFAULT NULL;
ALTER TABLE members ADD COLUMN IF NOT EXISTS selected_country VARCHAR(100) DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS signup_city      VARCHAR(100) DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS signup_region    VARCHAR(100) DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS signup_country   VARCHAR(80) DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS device_type      VARCHAR(20) DEFAULT 'Desktop';
ALTER TABLE members ADD COLUMN IF NOT EXISTS referrer         VARCHAR(255) DEFAULT 'Direct';

CREATE INDEX IF NOT EXISTS idx_members_created_at ON members (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_members_status ON members (status);
CREATE INDEX IF NOT EXISTS idx_members_email ON members (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_members_country ON members (country);
CREATE INDEX IF NOT EXISTS idx_members_signup_country ON members (signup_country);

-- 2. Contact / Correspondence Messages Inbox
CREATE TABLE IF NOT EXISTS messages (
  id              BIGSERIAL PRIMARY KEY,
  application_id  VARCHAR(40) DEFAULT '',
  name            VARCHAR(120) NOT NULL,
  email           VARCHAR(180) NOT NULL,
  phone           VARCHAR(50) DEFAULT '',
  country         VARCHAR(100) DEFAULT '',
  subject         VARCHAR(200) NOT NULL DEFAULT 'Fan Letter',
  message         TEXT NOT NULL,
  may_share       BOOLEAN NOT NULL DEFAULT FALSE,
  read_status     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS phone VARCHAR(50) DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_read_status ON messages (read_status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_app_id ON messages (application_id) WHERE application_id <> '';

-- 3. First-Party Lightweight Site Analytics Events
CREATE TABLE IF NOT EXISTS site_events (
  id              BIGSERIAL PRIMARY KEY,
  event_type      VARCHAR(40) NOT NULL
                  CHECK (event_type IN ('page_view', 'trailer_play', 'fan_club_open', 'card_download', 'cta_click')),
  page_path       VARCHAR(255) NOT NULL DEFAULT '/',
  label           VARCHAR(255) DEFAULT '',
  referrer        VARCHAR(255) DEFAULT 'Direct',
  country         VARCHAR(80) DEFAULT 'Unknown',
  region          VARCHAR(100) DEFAULT '',
  city            VARCHAR(100) DEFAULT '',
  device_type     VARCHAR(20) NOT NULL DEFAULT 'Desktop'
                  CHECK (device_type IN ('Mobile', 'Tablet', 'Desktop')),
  session_id      VARCHAR(80) NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE site_events ADD COLUMN IF NOT EXISTS region VARCHAR(100) DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_site_events_created_at ON site_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_site_events_type_created ON site_events (event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_site_events_session ON site_events (session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_site_events_page_path ON site_events (page_path);

-- 4. Email Automation & Delivery Logs
CREATE TABLE IF NOT EXISTS email_logs (
  id                  BIGSERIAL PRIMARY KEY,
  recipient_email     VARCHAR(180) NOT NULL,
  email_type          VARCHAR(60) NOT NULL DEFAULT 'welcome',
  subject             VARCHAR(255) NOT NULL DEFAULT '',
  status              VARCHAR(20) NOT NULL DEFAULT 'sent'
                      CHECK (status IN ('sent', 'failed')),
  error_message       TEXT DEFAULT '',
  provider            VARCHAR(40) DEFAULT 'resend',
  provider_message_id VARCHAR(120) DEFAULT '',
  retry_payload       JSONB DEFAULT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_logs_created_at ON email_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_logs_status ON email_logs (status);
CREATE INDEX IF NOT EXISTS idx_email_logs_recipient ON email_logs (LOWER(recipient_email));
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_logs_provider_msg_id ON email_logs (provider_message_id) WHERE provider_message_id <> '';

-- 5. Live Site Settings & Toggles
CREATE TABLE IF NOT EXISTS site_settings (
  key         VARCHAR(80) PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO site_settings (key, value) VALUES
  ('announcement_banner_enabled', 'false'::jsonb),
  ('announcement_banner_text', '""'::jsonb),
  ('fanclub_signups_open', 'true'::jsonb)
ON CONFLICT (key) DO NOTHING;
