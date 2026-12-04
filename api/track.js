// POST /api/track
// First-party lightweight analytics ingestion endpoint for js/site-tracker.js.
// Extracts real city/region/country from Vercel/Cloudflare headers (with fast IP fallback),
// device category (Mobile/Tablet/Desktop), referrer domain, and stores non-blocking events in `site_events`.

import { logSiteEvent } from './_lib/db.js';
import { parseReferrerDomain, resolveRequestGeo } from './_lib/geo.js';

const VALID_TYPES = new Set(['page_view', 'trailer_play', 'fan_club_open', 'card_download', 'cta_click']);

// Lightweight per-IP rate guard (max 120 events / minute per IP)
const BUCKET_MS = 60 * 1000;
const BUCKET_MAX = 120;
const ipEvents = new Map();

function isFlood(ip) {
  if (!ip) return false;
  const now = Date.now();
  const prev = (ipEvents.get(ip) || []).filter(ts => now - ts < BUCKET_MS);
  if (prev.length >= BUCKET_MAX) {
    ipEvents.set(ip, prev);
    return true;
  }
  prev.push(now);
  ipEvents.set(ip, prev);
  if (ipEvents.size > 3000) {
    for (const [k, arr] of ipEvents) {
      if (!arr.some(ts => now - ts < BUCKET_MS)) ipEvents.delete(k);
    }
  }
  return false;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Use POST.' });

  const ip = String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  if (isFlood(ip)) return res.status(429).json({ ok: false });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  if (!body || typeof body !== 'object') body = {};

  const eventType = VALID_TYPES.has(body.event_type) ? body.event_type : 'page_view';
  let pagePath = String(body.page_path || '/').split('?')[0].trim().slice(0, 255) || '/';
  if (pagePath === '/index.html') pagePath = '/';
  if (pagePath.startsWith('/admin')) return res.status(204).end();

  const label = String(body.label || '').trim().slice(0, 255);
  const referrer = parseReferrerDomain(body.referrer || '', req.headers?.host || '');
  const geo = await resolveRequestGeo(req, { allowIpFallback: true });
  const sessionId = String(body.session_id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);

  try {
    await logSiteEvent({
      event_type: eventType,
      page_path: pagePath,
      label,
      referrer,
      country: geo.country,
      region: geo.region,
      city: geo.city,
      device_type: geo.device_type,
      session_id: sessionId
    });
  } catch (err) {
    console.warn('[track] logSiteEvent skipped:', err?.message || err);
  }

  return res.status(202).json({ ok: true });
}
