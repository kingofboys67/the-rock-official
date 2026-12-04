// GET /api/site-settings
// Public read-only endpoint serving safe live site toggles (announcement banner + fan club open/closed).

import { getSiteSettings } from './_lib/db.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Use GET.' });
  }
  res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=30');
  try {
    const settings = await getSiteSettings();
    return res.status(200).json({
      ok: true,
      announcement_banner_enabled: Boolean(settings.announcement_banner_enabled),
      announcement_banner_text: String(settings.announcement_banner_text || ''),
      fanclub_signups_open: settings.fanclub_signups_open !== false
    });
  } catch {
    return res.status(200).json({
      ok: true,
      announcement_banner_enabled: false,
      announcement_banner_text: '',
      fanclub_signups_open: true
    });
  }
}
