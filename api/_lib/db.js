// Persistent Database Layer for dwaynejohnsonofficial.com Admin Command Center
// Primary: PostgreSQL via DATABASE_URL / POSTGRES_URL (Supabase, Neon, Vercel Postgres) using `pg`.
// Local Dev Fallback: File-backed JSON store (.local-admin-db.json) when DATABASE_URL is unset on localhost.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LOCAL_DB_FILE = path.join(ROOT_DIR, '.local-admin-db.json');

const DEFAULT_SETTINGS = {
  announcement_banner_enabled: false,
  announcement_banner_text: '',
  fanclub_signups_open: true
};

const VALID_MEMBER_STATUSES = new Set(['active', 'vip', 'pending', 'spam']);
const VALID_EVENT_TYPES = new Set(['page_view', 'trailer_play', 'fan_club_open', 'card_download', 'cta_click']);
const VALID_DEVICES = new Set(['Mobile', 'Tablet', 'Desktop']);

let pgPool = null;
let schemaEnsured = false;

export function getDatabaseUrl() {
  return String(process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
}

export function isLocalFallbackAllowed() {
  if (getDatabaseUrl()) return false;
  if (process.env.ADMIN_LOCAL_STORE === '1') return true;
  return !process.env.VERCEL;
}

async function getPool() {
  const url = getDatabaseUrl();
  if (!url) return null;
  if (pgPool) return pgPool;
  const mod = await import('pg');
  const Pool = mod.Pool || mod.default?.Pool;
  const isLocal = /@(localhost|127\.0\.0\.1)(:|\/)/i.test(url);
  pgPool = new Pool({
    connectionString: url,
    max: 5,
    idleTimeoutMillis: 15000,
    connectionTimeoutMillis: 8000,
    ssl: isLocal ? false : { rejectUnauthorized: false }
  });
  return pgPool;
}

async function ensurePgSchema(pool) {
  if (schemaEnsured) return;
  try {
    const schemaPath = path.join(ROOT_DIR, 'database/schema.sql');
    if (fs.existsSync(schemaPath)) {
      const sql = fs.readFileSync(schemaPath, 'utf8');
      await pool.query(sql);
    }
    schemaEnsured = true;
  } catch (err) {
    // Tables may already exist with restricted DDL permissions; continue and let queries verify
    console.warn('[db] ensurePgSchema warning:', err?.message || err);
    schemaEnsured = true;
  }
}

// ---------- Local Dev JSON Store (non-Vercel localhost only) ----------

function readLocalStore() {
  try {
    if (fs.existsSync(LOCAL_DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_DB_FILE, 'utf8'));
      return {
        seq: parsed.seq || { members: 1, messages: 1, site_events: 1, email_logs: 1 },
        members: Array.isArray(parsed.members) ? parsed.members : [],
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
        site_events: Array.isArray(parsed.site_events) ? parsed.site_events : [],
        email_logs: Array.isArray(parsed.email_logs) ? parsed.email_logs : [],
        site_settings: { ...DEFAULT_SETTINGS, ...(parsed.site_settings || {}) }
      };
    }
  } catch {}
  return {
    seq: { members: 1, messages: 1, site_events: 1, email_logs: 1 },
    members: [],
    messages: [],
    site_events: [],
    email_logs: [],
    site_settings: { ...DEFAULT_SETTINGS }
  };
}

function writeLocalStore(store) {
  const tmp = `${LOCAL_DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, LOCAL_DB_FILE);
}

function rangeToMs(range) {
  switch (range) {
    case '24h': return 24 * 60 * 60 * 1000;
    case '7d': return 7 * 24 * 60 * 60 * 1000;
    case '90d': return 90 * 24 * 60 * 60 * 1000;
    case '30d':
    default: return 30 * 24 * 60 * 60 * 1000;
  }
}

function rangeToPgInterval(range) {
  switch (range) {
    case '24h': return '24 hours';
    case '7d': return '7 days';
    case '90d': return '90 days';
    case '30d':
    default: return '30 days';
  }
}

function buildTimeBuckets(range) {
  const now = new Date();
  const buckets = [];
  if (range === '24h') {
    for (let i = 23; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 3600 * 1000);
      d.setMinutes(0, 0, 0);
      const key = d.toISOString().slice(0, 13); // YYYY-MM-DDTHH
      const label = d.toLocaleTimeString('en-US', { hour: 'numeric', hour12: true });
      buckets.push({ key, label, views: 0, signups: 0 });
    }
  } else {
    const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400 * 1000);
      const key = d.toISOString().slice(0, 10); // YYYY-MM-DD
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      buckets.push({ key, label, views: 0, signups: 0 });
    }
  }
  return buckets;
}

// ---------- Public Repository API ----------

export async function pingDatabase() {
  const start = Date.now();
  const pool = await getPool();
  if (pool) {
    try {
      await ensurePgSchema(pool);
      await pool.query('SELECT 1');
      return {
        ok: true,
        driver: 'postgres',
        label: 'PostgreSQL Connected',
        latencyMs: Date.now() - start
      };
    } catch (err) {
      return {
        ok: false,
        driver: 'postgres',
        label: 'PostgreSQL Error',
        error: err?.message || 'Connection failed',
        latencyMs: Date.now() - start
      };
    }
  }
  if (isLocalFallbackAllowed()) {
    readLocalStore();
    return {
      ok: true,
      driver: 'local-file',
      label: 'Local Dev Store (set DATABASE_URL for production)',
      latencyMs: Date.now() - start
    };
  }
  return {
    ok: false,
    driver: 'none',
    label: 'DATABASE_URL Not Set',
    error: 'Configure DATABASE_URL in Vercel Environment Variables.',
    latencyMs: Date.now() - start
  };
}

export async function createMember(input) {
  const selectedCountry = String(input.selected_country || input.location || input.country || '').slice(0, 100);
  const signupCity = String(input.signup_city || '').slice(0, 100);
  const signupRegion = String(input.signup_region || '').slice(0, 100);
  const signupCountry = String(input.signup_country || input.ip_country || '').slice(0, 80);
  const parsedAge = input.age != null && input.age !== '' && Number.isFinite(Number(input.age))
    ? Math.trunc(Number(input.age))
    : null;
  const data = {
    member_code: String(input.member_code || '').slice(0, 40),
    full_name: String(input.full_name || '').slice(0, 120),
    email: String(input.email || '').slice(0, 180),
    phone: String(input.phone || '').slice(0, 50),
    age: parsedAge,
    country: selectedCountry,
    selected_country: selectedCountry,
    signup_city: signupCity,
    signup_region: signupRegion,
    signup_country: signupCountry,
    device_type: VALID_DEVICES.has(input.device_type) ? input.device_type : 'Desktop',
    referrer: String(input.referrer || 'Direct').slice(0, 255),
    instagram: String(input.instagram || '').slice(0, 80),
    favorite_movie: String(input.favorite_movie || '').slice(0, 160),
    card_style: String(input.card_style || 'volt').slice(0, 40),
    note: String(input.note || '').slice(0, 4000),
    status: VALID_MEMBER_STATUSES.has(input.status) ? input.status : 'active',
    admin_notes: String(input.admin_notes || ''),
    ip_country: signupCountry
  };

  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const r = await pool.query(
      `INSERT INTO members (
         member_code, full_name, email, phone, age, country, selected_country,
         signup_city, signup_region, signup_country, device_type, referrer,
         instagram, favorite_movie, card_style, note, status, admin_notes, ip_country
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       ON CONFLICT (member_code) DO UPDATE SET
         full_name = EXCLUDED.full_name,
         email = EXCLUDED.email,
         phone = EXCLUDED.phone,
         age = COALESCE(EXCLUDED.age, members.age),
         country = EXCLUDED.country,
         selected_country = EXCLUDED.selected_country,
         signup_city = COALESCE(NULLIF(EXCLUDED.signup_city, ''), members.signup_city),
         signup_region = COALESCE(NULLIF(EXCLUDED.signup_region, ''), members.signup_region),
         signup_country = COALESCE(NULLIF(EXCLUDED.signup_country, ''), members.signup_country),
         device_type = EXCLUDED.device_type,
         referrer = EXCLUDED.referrer,
         instagram = EXCLUDED.instagram,
         favorite_movie = EXCLUDED.favorite_movie,
         card_style = EXCLUDED.card_style,
         note = EXCLUDED.note
       RETURNING *`,
      [
        data.member_code, data.full_name, data.email, data.phone, data.age, data.country, data.selected_country,
        data.signup_city, data.signup_region, data.signup_country, data.device_type, data.referrer,
        data.instagram, data.favorite_movie, data.card_style, data.note, data.status, data.admin_notes, data.ip_country
      ]
    );
    return r.rows[0];
  }

  if (!isLocalFallbackAllowed()) return null;
  const store = readLocalStore();
  const existing = store.members.find(m => m.member_code === data.member_code);
  if (existing) {
    Object.assign(existing, {
      full_name: data.full_name,
      email: data.email,
      phone: data.phone,
      age: data.age ?? existing.age ?? null,
      country: data.country,
      selected_country: data.selected_country,
      signup_city: data.signup_city || existing.signup_city || '',
      signup_region: data.signup_region || existing.signup_region || '',
      signup_country: data.signup_country || existing.signup_country || '',
      device_type: data.device_type,
      referrer: data.referrer,
      instagram: data.instagram,
      favorite_movie: data.favorite_movie,
      card_style: data.card_style,
      note: data.note
    });
    writeLocalStore(store);
    return existing;
  }
  const row = {
    id: store.seq.members++,
    ...data,
    created_at: new Date().toISOString()
  };
  store.members.unshift(row);
  writeLocalStore(store);
  return row;
}

export async function listMembers({
  search = '',
  status = 'all',
  country = 'all',
  dateRange = 'all',
  sortBy = 'created_at',
  sortDir = 'desc',
  page = 1,
  limit = 15,
  all = false
} = {}) {
  const safeSortCols = {
    full_name: 'full_name',
    email: 'email',
    age: 'age',
    country: 'country',
    member_code: 'member_code',
    favorite_movie: 'favorite_movie',
    status: 'status',
    created_at: 'created_at'
  };
  const orderCol = safeSortCols[sortBy] || 'created_at';
  const orderDir = String(sortDir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const pageNum = Math.max(1, Number(page) || 1);
  const perPage = Math.min(100, Math.max(1, Number(limit) || 15));

  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const where = [];
    const params = [];
    if (search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      const p = `$${params.length}`;
      where.push(`(LOWER(full_name) LIKE ${p} OR LOWER(email) LIKE ${p} OR LOWER(phone) LIKE ${p} OR LOWER(member_code) LIKE ${p} OR LOWER(country) LIKE ${p} OR LOWER(signup_city) LIKE ${p} OR LOWER(signup_country) LIKE ${p} OR LOWER(favorite_movie) LIKE ${p})`);
    }
    if (status && status !== 'all' && VALID_MEMBER_STATUSES.has(status)) {
      params.push(status);
      where.push(`status = $${params.length}`);
    }
    if (country && country !== 'all') {
      params.push(country);
      where.push(`country = $${params.length}`);
    }
    if (dateRange && dateRange !== 'all') {
      const interval = dateRange === 'today' ? '24 hours' : rangeToPgInterval(dateRange);
      where.push(`created_at >= NOW() - INTERVAL '${interval}'`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRes = await pool.query(`SELECT COUNT(*)::int AS total FROM members ${whereSql}`, params);
    const total = countRes.rows[0]?.total || 0;

    const countriesRes = await pool.query(`SELECT DISTINCT country FROM members WHERE country <> '' ORDER BY country ASC LIMIT 200`);
    const countries = countriesRes.rows.map(r => r.country);

    let rows;
    if (all) {
      const r = await pool.query(`SELECT * FROM members ${whereSql} ORDER BY ${orderCol} ${orderDir} LIMIT 5000`, params);
      rows = r.rows;
    } else {
      const offset = (pageNum - 1) * perPage;
      const r = await pool.query(
        `SELECT * FROM members ${whereSql} ORDER BY ${orderCol} ${orderDir} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, perPage, offset]
      );
      rows = r.rows;
    }
    return {
      members: rows,
      total,
      page: pageNum,
      limit: perPage,
      totalPages: Math.max(1, Math.ceil(total / perPage)),
      countries
    };
  }

  if (!isLocalFallbackAllowed()) {
    return {
      members: [],
      total: 0,
      page: pageNum,
      limit: perPage,
      totalPages: 1,
      countries: [],
      dbUnconfigured: true
    };
  }
  const store = readLocalStore();
  const countries = [...new Set(store.members.map(m => m.country).filter(Boolean))].sort();
  let rows = [...store.members];
  const q = search.trim().toLowerCase();
  if (q) {
    rows = rows.filter(m =>
      [m.full_name, m.email, m.phone, m.member_code, m.country, m.signup_city, m.signup_region, m.signup_country, m.favorite_movie].join(' ').toLowerCase().includes(q)
    );
  }
  if (status && status !== 'all') rows = rows.filter(m => m.status === status);
  if (country && country !== 'all') rows = rows.filter(m => m.country === country);
  if (dateRange && dateRange !== 'all') {
    const ms = dateRange === 'today' ? 86400000 : rangeToMs(dateRange);
    const cutoff = Date.now() - ms;
    rows = rows.filter(m => new Date(m.created_at).getTime() >= cutoff);
  }
  rows.sort((a, b) => {
    const av = String(a[orderCol] ?? '').toLowerCase();
    const bv = String(b[orderCol] ?? '').toLowerCase();
    if (av < bv) return orderDir === 'ASC' ? -1 : 1;
    if (av > bv) return orderDir === 'ASC' ? 1 : -1;
    return 0;
  });
  const total = rows.length;
  const paged = all ? rows : rows.slice((pageNum - 1) * perPage, pageNum * perPage);
  return {
    members: paged,
    total,
    page: pageNum,
    limit: perPage,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
    countries
  };
}

export async function getMemberById(id) {
  const numId = Number(id);
  if (!Number.isFinite(numId)) return null;
  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const r = await pool.query('SELECT * FROM members WHERE id = $1', [numId]);
    return r.rows[0] || null;
  }
  if (!isLocalFallbackAllowed()) return null;
  const store = readLocalStore();
  return store.members.find(m => Number(m.id) === numId) || null;
}

export async function updateMember(id, { status, admin_notes }) {
  const numId = Number(id);
  if (!Number.isFinite(numId)) return null;
  const hasStatus = status !== undefined && VALID_MEMBER_STATUSES.has(status);
  const hasNotes = admin_notes !== undefined;

  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const sets = [];
    const params = [];
    if (hasStatus) {
      params.push(status);
      sets.push(`status = $${params.length}`);
    }
    if (hasNotes) {
      params.push(String(admin_notes).slice(0, 4000));
      sets.push(`admin_notes = $${params.length}`);
    }
    if (!sets.length) return getMemberById(numId);
    params.push(numId);
    const r = await pool.query(`UPDATE members SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`, params);
    return r.rows[0] || null;
  }

  if (!isLocalFallbackAllowed()) return null;
  const store = readLocalStore();
  const row = store.members.find(m => Number(m.id) === numId);
  if (!row) return null;
  if (hasStatus) row.status = status;
  if (hasNotes) row.admin_notes = String(admin_notes).slice(0, 4000);
  writeLocalStore(store);
  return row;
}

export async function deleteMember(id) {
  const numId = Number(id);
  if (!Number.isFinite(numId)) return false;
  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const r = await pool.query('DELETE FROM members WHERE id = $1', [numId]);
    return r.rowCount > 0;
  }
  if (!isLocalFallbackAllowed()) return false;
  const store = readLocalStore();
  const before = store.members.length;
  store.members = store.members.filter(m => Number(m.id) !== numId);
  if (store.members.length !== before) {
    writeLocalStore(store);
    return true;
  }
  return false;
}

// ---------- Messages Inbox ----------

export async function createMessage(input) {
  const data = {
    application_id: String(input.application_id || '').slice(0, 40),
    name: String(input.name || '').slice(0, 120),
    email: String(input.email || '').slice(0, 180),
    country: String(input.country || '').slice(0, 100),
    subject: String(input.subject || 'Fan Letter').slice(0, 200),
    message: String(input.message || '').slice(0, 4000),
    may_share: Boolean(input.may_share),
    read_status: false
  };

  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const r = await pool.query(
      `INSERT INTO messages (application_id, name, email, country, subject, message, may_share, read_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [data.application_id, data.name, data.email, data.country, data.subject, data.message, data.may_share, data.read_status]
    );
    return r.rows[0];
  }
  if (!isLocalFallbackAllowed()) return null;
  const store = readLocalStore();
  const row = { id: store.seq.messages++, ...data, created_at: new Date().toISOString() };
  store.messages.unshift(row);
  writeLocalStore(store);
  return row;
}

export async function listMessages({ filter = 'all', search = '' } = {}) {
  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const where = [];
    const params = [];
    if (filter === 'unread') where.push('read_status = FALSE');
    if (filter === 'read') where.push('read_status = TRUE');
    if (search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      const p = `$${params.length}`;
      where.push(`(LOWER(name) LIKE ${p} OR LOWER(email) LIKE ${p} OR LOWER(subject) LIKE ${p} OR LOWER(message) LIKE ${p})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const r = await pool.query(`SELECT * FROM messages ${whereSql} ORDER BY created_at DESC LIMIT 500`, params);
    const unreadRes = await pool.query('SELECT COUNT(*)::int AS c FROM messages WHERE read_status = FALSE');
    return { messages: r.rows, unreadCount: unreadRes.rows[0]?.c || 0 };
  }
  if (!isLocalFallbackAllowed()) return { messages: [], unreadCount: 0, dbUnconfigured: true };
  const store = readLocalStore();
  const unreadCount = store.messages.filter(m => !m.read_status).length;
  let rows = [...store.messages];
  if (filter === 'unread') rows = rows.filter(m => !m.read_status);
  if (filter === 'read') rows = rows.filter(m => m.read_status);
  const q = search.trim().toLowerCase();
  if (q) rows = rows.filter(m => [m.name, m.email, m.subject, m.message].join(' ').toLowerCase().includes(q));
  rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  return { messages: rows, unreadCount };
}

export async function updateMessage(id, { read_status }) {
  const numId = Number(id);
  if (!Number.isFinite(numId)) return null;
  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const r = await pool.query('UPDATE messages SET read_status = $1 WHERE id = $2 RETURNING *', [Boolean(read_status), numId]);
    return r.rows[0] || null;
  }
  if (!isLocalFallbackAllowed()) return null;
  const store = readLocalStore();
  const row = store.messages.find(m => Number(m.id) === numId);
  if (!row) return null;
  row.read_status = Boolean(read_status);
  writeLocalStore(store);
  return row;
}

export async function deleteMessage(id) {
  const numId = Number(id);
  if (!Number.isFinite(numId)) return false;
  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const r = await pool.query('DELETE FROM messages WHERE id = $1', [numId]);
    return r.rowCount > 0;
  }
  if (!isLocalFallbackAllowed()) return false;
  const store = readLocalStore();
  const before = store.messages.length;
  store.messages = store.messages.filter(m => Number(m.id) !== numId);
  if (store.messages.length !== before) {
    writeLocalStore(store);
    return true;
  }
  return false;
}

// ---------- Site Events ----------

export async function logSiteEvent(input) {
  const eventType = VALID_EVENT_TYPES.has(input.event_type) ? input.event_type : 'page_view';
  const deviceType = VALID_DEVICES.has(input.device_type) ? input.device_type : 'Desktop';
  const data = {
    event_type: eventType,
    page_path: String(input.page_path || '/').slice(0, 255),
    label: String(input.label || '').slice(0, 255),
    referrer: String(input.referrer || 'Direct').slice(0, 255),
    country: String(input.country || 'Unknown').slice(0, 80),
    region: String(input.region || '').slice(0, 100),
    city: String(input.city || '').slice(0, 100),
    device_type: deviceType,
    session_id: String(input.session_id || '').slice(0, 80)
  };

  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const r = await pool.query(
      `INSERT INTO site_events (event_type, page_path, label, referrer, country, region, city, device_type, session_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, created_at`,
      [data.event_type, data.page_path, data.label, data.referrer, data.country, data.region, data.city, data.device_type, data.session_id]
    );
    return r.rows[0];
  }
  if (!isLocalFallbackAllowed()) return null;
  const store = readLocalStore();
  const row = { id: store.seq.site_events++, ...data, created_at: new Date().toISOString() };
  store.site_events.unshift(row);
  if (store.site_events.length > 5000) store.site_events.length = 5000;
  writeLocalStore(store);
  return row;
}

// ---------- Email Logs ----------

export async function logEmail(input) {
  const data = {
    recipient_email: String(input.recipient_email || '').slice(0, 180),
    email_type: String(input.email_type || 'welcome').slice(0, 60),
    subject: String(input.subject || '').slice(0, 255),
    status: input.status === 'sent' ? 'sent' : 'failed',
    error_message: String(input.error_message || '').slice(0, 1000),
    provider: String(input.provider || 'resend').slice(0, 40),
    provider_message_id: String(input.provider_message_id || '').slice(0, 120),
    retry_payload: input.retry_payload || null
  };

  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const r = await pool.query(
      `INSERT INTO email_logs (recipient_email, email_type, subject, status, error_message, provider, provider_message_id, retry_payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        data.recipient_email, data.email_type, data.subject, data.status,
        data.error_message, data.provider, data.provider_message_id,
        data.retry_payload ? JSON.stringify(data.retry_payload) : null
      ]
    );
    return r.rows[0];
  }
  if (!isLocalFallbackAllowed()) return null;
  const store = readLocalStore();
  const row = { id: store.seq.email_logs++, ...data, created_at: new Date().toISOString() };
  store.email_logs.unshift(row);
  if (store.email_logs.length > 2000) store.email_logs.length = 2000;
  writeLocalStore(store);
  return row;
}

export async function listEmailLogs({ status = 'all', search = '', limit = 200 } = {}) {
  const maxRows = Math.min(500, Math.max(1, Number(limit) || 200));
  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const where = [];
    const params = [];
    if (status === 'sent' || status === 'failed') {
      params.push(status);
      where.push(`status = $${params.length}`);
    }
    if (search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      const p = `$${params.length}`;
      where.push(`(LOWER(recipient_email) LIKE ${p} OR LOWER(subject) LIKE ${p} OR LOWER(email_type) LIKE ${p} OR LOWER(error_message) LIKE ${p})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const r = await pool.query(
      `SELECT id, recipient_email, email_type, subject, status, error_message, provider, provider_message_id, (retry_payload IS NOT NULL) AS can_retry, created_at
       FROM email_logs ${whereSql} ORDER BY created_at DESC LIMIT $${params.length + 1}`,
      [...params, maxRows]
    );
    const statsRes = await pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
              COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
       FROM email_logs`
    );
    const s = statsRes.rows[0] || { total: 0, sent: 0, failed: 0 };
    return {
      emails: r.rows,
      summary: {
        total: s.total,
        sent: s.sent,
        failed: s.failed,
        deliveryRate: s.total ? Math.round((s.sent / s.total) * 1000) / 10 : 100
      }
    };
  }

  if (!isLocalFallbackAllowed()) {
    return {
      emails: [],
      summary: { total: 0, sent: 0, failed: 0, deliveryRate: 100 },
      dbUnconfigured: true
    };
  }
  const store = readLocalStore();
  const total = store.email_logs.length;
  const sent = store.email_logs.filter(e => e.status === 'sent').length;
  const failed = total - sent;
  let rows = [...store.email_logs];
  if (status === 'sent' || status === 'failed') rows = rows.filter(e => e.status === status);
  const q = search.trim().toLowerCase();
  if (q) rows = rows.filter(e => [e.recipient_email, e.subject, e.email_type, e.error_message].join(' ').toLowerCase().includes(q));
  rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  return {
    emails: rows.slice(0, maxRows).map(({ retry_payload, ...rest }) => ({ ...rest, can_retry: Boolean(retry_payload) })),
    summary: {
      total,
      sent,
      failed,
      deliveryRate: total ? Math.round((sent / total) * 1000) / 10 : 100
    }
  };
}

export async function getEmailLogById(id) {
  const numId = Number(id);
  if (!Number.isFinite(numId)) return null;
  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const r = await pool.query('SELECT * FROM email_logs WHERE id = $1', [numId]);
    return r.rows[0] || null;
  }
  if (!isLocalFallbackAllowed()) return null;
  const store = readLocalStore();
  return store.email_logs.find(e => Number(e.id) === numId) || null;
}

// ---------- Site Settings ----------

export async function getSiteSettings() {
  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const r = await pool.query('SELECT key, value FROM site_settings');
    const out = { ...DEFAULT_SETTINGS };
    for (const row of r.rows) {
      if (row.key in out) out[row.key] = row.value;
    }
    return out;
  }
  if (isLocalFallbackAllowed()) {
    return { ...DEFAULT_SETTINGS, ...readLocalStore().site_settings };
  }
  return { ...DEFAULT_SETTINGS };
}

export async function updateSiteSettings(patch) {
  const current = await getSiteSettings();
  const next = {
    announcement_banner_enabled: patch.announcement_banner_enabled !== undefined
      ? Boolean(patch.announcement_banner_enabled)
      : current.announcement_banner_enabled,
    announcement_banner_text: patch.announcement_banner_text !== undefined
      ? String(patch.announcement_banner_text).trim().slice(0, 240)
      : current.announcement_banner_text,
    fanclub_signups_open: patch.fanclub_signups_open !== undefined
      ? Boolean(patch.fanclub_signups_open)
      : current.fanclub_signups_open
  };

  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    for (const [k, v] of Object.entries(next)) {
      await pool.query(
        `INSERT INTO site_settings (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [k, JSON.stringify(v)]
      );
    }
    return next;
  }
  if (!isLocalFallbackAllowed()) throw new Error('Add DATABASE_URL in Vercel Environment Variables to save live site toggles.');
  const store = readLocalStore();
  store.site_settings = next;
  writeLocalStore(store);
  return next;
}

// ---------- Overview, Live Feed, Trend Chart & Analytics Breakdown ----------

function formatEventFeedItem(ev) {
  const loc = [ev.city, ev.country].filter(v => v && v !== 'Unknown').join(', ');
  const where = loc ? ` from ${loc}` : '';
  switch (ev.event_type) {
    case 'trailer_play':
      return {
        kind: 'trailer',
        title: `Played trailer: ${ev.label || 'Featured Film'}`,
        detail: `${ev.page_path} · ${ev.device_type}${where}`,
        created_at: ev.created_at
      };
    case 'card_download':
      return {
        kind: 'download',
        title: `Downloaded VIP membership pass`,
        detail: `${ev.label || ev.page_path} · ${ev.device_type}${where}`,
        created_at: ev.created_at
      };
    case 'fan_club_open':
      return {
        kind: 'fanclub',
        title: `Opened Fan Club section`,
        detail: `${ev.page_path} · ${ev.device_type}${where}`,
        created_at: ev.created_at
      };
    case 'cta_click':
      return {
        kind: 'cta',
        title: `Clicked CTA: ${ev.label || 'Action'}`,
        detail: `${ev.page_path} · ${ev.device_type}${where}`,
        created_at: ev.created_at
      };
    case 'page_view':
    default:
      return {
        kind: 'pageview',
        title: `Visited ${ev.page_path} from ${ev.device_type}`,
        detail: `${loc || 'Direct'}${ev.referrer && ev.referrer !== 'Direct' ? ` via ${ev.referrer}` : ''}`,
        created_at: ev.created_at
      };
  }
}

export async function getOverviewAndAnalytics(range = '7d') {
  const safeRange = ['24h', '7d', '30d', '90d'].includes(range) ? range : '7d';
  const buckets = buildTimeBuckets(safeRange);
  const bucketMap = new Map(buckets.map(b => [b.key, b]));
  const sliceLen = safeRange === '24h' ? 13 : 10;

  const pool = await getPool();
  if (pool) {
    await ensurePgSchema(pool);
    const interval = rangeToPgInterval(safeRange);

    const [
      memberKpi,
      eventKpi,
      emailKpi,
      unreadMsgKpi,
      trendEvents,
      trendMembers,
      topPagesRes,
      topMoviesRes,
      topCountriesRes,
      topLocationsEventsRes,
      topLocationsMembersRes,
      topReferrersRes,
      deviceSplitRes,
      recentMembers,
      recentEvents,
      recentEmails,
      recentMessages
    ] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS today,
          COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS last7,
          COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int AS last30
        FROM members WHERE status <> 'spam'
      `),
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE event_type = 'page_view')::int AS total_views,
          COUNT(DISTINCT NULLIF(session_id, ''))::int AS unique_visitors,
          COUNT(DISTINCT NULLIF(session_id, '')) FILTER (WHERE created_at >= NOW() - INTERVAL '5 minutes')::int AS active_5m
        FROM site_events
      `),
      pool.query(`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
          COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
        FROM email_logs
      `),
      pool.query(`SELECT COUNT(*)::int AS unread FROM messages WHERE read_status = FALSE`),
      pool.query(`SELECT created_at FROM site_events WHERE event_type = 'page_view' AND created_at >= NOW() - INTERVAL '${interval}'`),
      pool.query(`SELECT created_at FROM members WHERE status <> 'spam' AND created_at >= NOW() - INTERVAL '${interval}'`),
      pool.query(`
        SELECT page_path, COUNT(*)::int AS views, COUNT(DISTINCT NULLIF(session_id, ''))::int AS visitors
        FROM site_events
        WHERE event_type = 'page_view' AND created_at >= NOW() - INTERVAL '${interval}'
        GROUP BY page_path ORDER BY views DESC LIMIT 12
      `),
      pool.query(`
        SELECT label, COUNT(*)::int AS plays
        FROM site_events
        WHERE event_type = 'trailer_play' AND label <> '' AND created_at >= NOW() - INTERVAL '${interval}'
        GROUP BY label ORDER BY plays DESC LIMIT 12
      `),
      pool.query(`
        SELECT country, COUNT(*)::int AS count
        FROM site_events
        WHERE event_type = 'page_view' AND created_at >= NOW() - INTERVAL '${interval}'
        GROUP BY country ORDER BY count DESC LIMIT 10
      `),
      pool.query(`
        SELECT COALESCE(NULLIF(city, ''), '') AS city,
               COALESCE(NULLIF(region, ''), '') AS region,
               COALESCE(NULLIF(country, ''), 'Unknown') AS country,
               COUNT(*)::int AS visitors
        FROM site_events
        WHERE event_type = 'page_view' AND created_at >= NOW() - INTERVAL '${interval}'
        GROUP BY city, region, country ORDER BY visitors DESC LIMIT 20
      `),
      pool.query(`
        SELECT COALESCE(NULLIF(signup_city, ''), '') AS city,
               COALESCE(NULLIF(signup_region, ''), '') AS region,
               COALESCE(NULLIF(signup_country, ''), COALESCE(NULLIF(country, ''), 'Unknown')) AS country,
               COUNT(*)::int AS signups
        FROM members
        WHERE status <> 'spam' AND created_at >= NOW() - INTERVAL '${interval}'
        GROUP BY city, region, country ORDER BY signups DESC LIMIT 20
      `),
      pool.query(`
        SELECT referrer, COUNT(*)::int AS count
        FROM site_events
        WHERE event_type = 'page_view' AND created_at >= NOW() - INTERVAL '${interval}'
        GROUP BY referrer ORDER BY count DESC LIMIT 10
      `),
      pool.query(`
        SELECT device_type, COUNT(*)::int AS count
        FROM site_events
        WHERE event_type = 'page_view' AND created_at >= NOW() - INTERVAL '${interval}'
        GROUP BY device_type
      `),
      pool.query(`SELECT full_name, country, signup_city, signup_region, signup_country, member_code, created_at FROM members ORDER BY created_at DESC LIMIT 12`),
      pool.query(`SELECT event_type, page_path, label, referrer, country, region, city, device_type, created_at FROM site_events ORDER BY created_at DESC LIMIT 25`),
      pool.query(`SELECT recipient_email, email_type, subject, status, created_at FROM email_logs ORDER BY created_at DESC LIMIT 12`),
      pool.query(`SELECT name, subject, country, created_at FROM messages ORDER BY created_at DESC LIMIT 8`)
    ]);

    const locMap = new Map();
    const locKey = (city, region, country) => {
      const parts = [city, region, country].map(v => String(v || '').trim()).filter(v => v && v !== 'Unknown');
      return parts.length ? parts.join(', ') : 'Unknown';
    };
    for (const r of topLocationsEventsRes.rows) {
      const k = locKey(r.city, r.region, r.country);
      const cur = locMap.get(k) || { location: k, visitors: 0, signups: 0 };
      cur.visitors += r.visitors;
      locMap.set(k, cur);
    }
    for (const r of topLocationsMembersRes.rows) {
      const k = locKey(r.city, r.region, r.country);
      const cur = locMap.get(k) || { location: k, visitors: 0, signups: 0 };
      cur.signups += r.signups;
      locMap.set(k, cur);
    }
    const topLocations = [...locMap.values()]
      .sort((a, b) => (b.signups * 3 + b.visitors) - (a.signups * 3 + a.visitors))
      .slice(0, 10);

    for (const r of trendEvents.rows) {
      const k = new Date(r.created_at).toISOString().slice(0, sliceLen);
      const b = bucketMap.get(k);
      if (b) b.views++;
    }
    for (const r of trendMembers.rows) {
      const k = new Date(r.created_at).toISOString().slice(0, sliceLen);
      const b = bucketMap.get(k);
      if (b) b.signups++;
    }

    const devices = { Mobile: 0, Tablet: 0, Desktop: 0 };
    for (const r of deviceSplitRes.rows) {
      if (r.device_type in devices) devices[r.device_type] = r.count;
    }

    const mk = memberKpi.rows[0] || { total: 0, today: 0, last7: 0, last30: 0 };
    const ek = eventKpi.rows[0] || { total_views: 0, unique_visitors: 0, active_5m: 0 };
    const em = emailKpi.rows[0] || { total: 0, sent: 0, failed: 0 };

    const feed = [
      ...recentMembers.rows.map(m => {
        const geoLoc = locKey(m.signup_city, m.signup_region, m.signup_country);
        const where = geoLoc !== 'Unknown' ? geoLoc : (m.country || '');
        return {
          kind: 'signup',
          title: `New Fan Club signup${where ? ` from ${where}` : ''}`,
          detail: `${m.full_name} (#${m.member_code})`,
          created_at: m.created_at
        };
      }),
      ...recentMessages.rows.map(m => ({
        kind: 'message',
        title: `New letter from ${m.name}`,
        detail: `${m.subject}${m.country ? ` · ${m.country}` : ''}`,
        created_at: m.created_at
      })),
      ...recentEmails.rows.map(e => ({
        kind: e.status === 'sent' ? 'email_ok' : 'email_err',
        title: e.status === 'sent' ? `${e.email_type === 'welcome' ? 'Welcome email' : 'Email'} delivered` : `Email delivery failed`,
        detail: `${e.recipient_email} · ${e.subject}`,
        created_at: e.created_at
      })),
      ...recentEvents.rows.map(formatEventFeedItem)
    ]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, 35);

    return {
      range: safeRange,
      kpis: {
        totalMembers: mk.total,
        newMembersToday: mk.today,
        newMembers7d: mk.last7,
        newMembers30d: mk.last30,
        totalPageViews: ek.total_views,
        uniqueVisitors: ek.unique_visitors,
        activeVisitors5m: ek.active_5m,
        emailDeliveryRate: em.total ? Math.round((em.sent / em.total) * 1000) / 10 : 100,
        emailsSent: em.sent,
        emailsFailed: em.failed,
        unreadMessages: unreadMsgKpi.rows[0]?.unread || 0
      },
      trend: buckets,
      activityFeed: feed,
      analytics: {
        topPages: topPagesRes.rows,
        topMovies: topMoviesRes.rows,
        topCountries: topCountriesRes.rows,
        topLocations,
        topReferrers: topReferrersRes.rows,
        devices
      }
    };
  }

  // Local Dev Store Computation
  if (!isLocalFallbackAllowed()) {
    return {
      range: safeRange,
      dbUnconfigured: true,
      kpis: {
        totalMembers: 0,
        newMembersToday: 0,
        newMembers7d: 0,
        newMembers30d: 0,
        totalPageViews: 0,
        uniqueVisitors: 0,
        activeVisitors5m: 0,
        emailDeliveryRate: 100,
        emailsSent: 0,
        emailsFailed: 0,
        unreadMessages: 0
      },
      trend: buckets,
      activityFeed: [],
      analytics: {
        topPages: [],
        topMovies: [],
        topCountries: [],
        topLocations: [],
        topReferrers: [],
        devices: { Mobile: 0, Tablet: 0, Desktop: 0 }
      }
    };
  }
  const store = readLocalStore();
  const now = Date.now();
  const cutoff = now - rangeToMs(safeRange);

  const nonSpamMembers = store.members.filter(m => m.status !== 'spam');
  const newMembersToday = nonSpamMembers.filter(m => now - new Date(m.created_at).getTime() <= 86400000).length;
  const newMembers7d = nonSpamMembers.filter(m => now - new Date(m.created_at).getTime() <= 7 * 86400000).length;
  const newMembers30d = nonSpamMembers.filter(m => now - new Date(m.created_at).getTime() <= 30 * 86400000).length;

  const allPageViews = store.site_events.filter(e => e.event_type === 'page_view');
  const uniqueAllSessions = new Set(store.site_events.map(e => e.session_id).filter(Boolean));
  const active5mSessions = new Set(
    store.site_events.filter(e => now - new Date(e.created_at).getTime() <= 5 * 60 * 1000).map(e => e.session_id).filter(Boolean)
  );

  const emailsTotal = store.email_logs.length;
  const emailsSent = store.email_logs.filter(e => e.status === 'sent').length;
  const emailsFailed = emailsTotal - emailsSent;

  const rangeEvents = store.site_events.filter(e => new Date(e.created_at).getTime() >= cutoff);
  const rangeViews = rangeEvents.filter(e => e.event_type === 'page_view');

  for (const e of rangeViews) {
    const b = bucketMap.get(new Date(e.created_at).toISOString().slice(0, sliceLen));
    if (b) b.views++;
  }
  for (const m of nonSpamMembers) {
    if (new Date(m.created_at).getTime() < cutoff) continue;
    const b = bucketMap.get(new Date(m.created_at).toISOString().slice(0, sliceLen));
    if (b) b.signups++;
  }

  // Aggregations
  const pagesMap = new Map();
  const countriesMap = new Map();
  const locationsMap = new Map();
  const referrersMap = new Map();
  const devices = { Mobile: 0, Tablet: 0, Desktop: 0 };

  const fmtLoc = (city, region, country) => {
    const parts = [city, region, country].map(v => String(v || '').trim()).filter(v => v && v !== 'Unknown');
    return parts.length ? parts.join(', ') : 'Unknown';
  };

  for (const e of rangeViews) {
    const p = pagesMap.get(e.page_path) || { page_path: e.page_path, views: 0, sessions: new Set() };
    p.views++;
    if (e.session_id) p.sessions.add(e.session_id);
    pagesMap.set(e.page_path, p);

    const c = e.country || 'Unknown';
    countriesMap.set(c, (countriesMap.get(c) || 0) + 1);

    const loc = fmtLoc(e.city, e.region, e.country);
    const lcur = locationsMap.get(loc) || { location: loc, visitors: 0, signups: 0 };
    lcur.visitors++;
    locationsMap.set(loc, lcur);

    const r = e.referrer || 'Direct';
    referrersMap.set(r, (referrersMap.get(r) || 0) + 1);

    if (e.device_type in devices) devices[e.device_type]++;
  }

  for (const m of nonSpamMembers) {
    if (new Date(m.created_at).getTime() < cutoff) continue;
    const loc = fmtLoc(m.signup_city, m.signup_region, m.signup_country || m.ip_country || m.country);
    const lcur = locationsMap.get(loc) || { location: loc, visitors: 0, signups: 0 };
    lcur.signups++;
    locationsMap.set(loc, lcur);
  }

  const moviesMap = new Map();
  for (const e of rangeEvents.filter(x => x.event_type === 'trailer_play' && x.label)) {
    moviesMap.set(e.label, (moviesMap.get(e.label) || 0) + 1);
  }

  const feed = [
    ...store.members.slice(0, 12).map(m => {
      const geoLoc = fmtLoc(m.signup_city, m.signup_region, m.signup_country || m.ip_country);
      const where = geoLoc !== 'Unknown' ? geoLoc : (m.country || '');
      return {
        kind: 'signup',
        title: `New Fan Club signup${where ? ` from ${where}` : ''}`,
        detail: `${m.full_name} (#${m.member_code})`,
        created_at: m.created_at
      };
    }),
    ...store.messages.slice(0, 8).map(m => ({
      kind: 'message',
      title: `New letter from ${m.name}`,
      detail: `${m.subject}${m.country ? ` · ${m.country}` : ''}`,
      created_at: m.created_at
    })),
    ...store.email_logs.slice(0, 12).map(e => ({
      kind: e.status === 'sent' ? 'email_ok' : 'email_err',
      title: e.status === 'sent' ? `${e.email_type === 'welcome' ? 'Welcome email' : 'Email'} delivered` : `Email delivery failed`,
      detail: `${e.recipient_email} · ${e.subject}`,
      created_at: e.created_at
    })),
    ...store.site_events.slice(0, 25).map(formatEventFeedItem)
  ]
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 35);

  return {
    range: safeRange,
    kpis: {
      totalMembers: nonSpamMembers.length,
      newMembersToday,
      newMembers7d,
      newMembers30d,
      totalPageViews: allPageViews.length,
      uniqueVisitors: uniqueAllSessions.size,
      activeVisitors5m: active5mSessions.size,
      emailDeliveryRate: emailsTotal ? Math.round((emailsSent / emailsTotal) * 1000) / 10 : 100,
      emailsSent,
      emailsFailed,
      unreadMessages: store.messages.filter(m => !m.read_status).length
    },
    trend: buckets,
    activityFeed: feed,
    analytics: {
      topPages: [...pagesMap.values()]
        .map(p => ({ page_path: p.page_path, views: p.views, visitors: p.sessions.size }))
        .sort((a, b) => b.views - a.views)
        .slice(0, 12),
      topMovies: [...moviesMap.entries()]
        .map(([label, plays]) => ({ label, plays }))
        .sort((a, b) => b.plays - a.plays)
        .slice(0, 12),
      topCountries: [...countriesMap.entries()]
        .map(([country, count]) => ({ country, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
      topLocations: [...locationsMap.values()]
        .sort((a, b) => (b.signups * 3 + b.visitors) - (a.signups * 3 + a.visitors))
        .slice(0, 10),
      topReferrers: [...referrersMap.entries()]
        .map(([referrer, count]) => ({ referrer, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
      devices
    }
  };
}
