// /api/admin/settings
// GET       -> Retrieve current site_settings toggles
// PUT/PATCH -> Update announcement banner & fan club signup status

import { parseJsonBody, requireAdmin } from '../_lib/auth.js';
import { getSiteSettings, updateSiteSettings } from '../_lib/db.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  try {
    if (req.method === 'GET') {
      const settings = await getSiteSettings();
      return res.status(200).json({ ok: true, settings });
    }

    if (req.method === 'PUT' || req.method === 'PATCH' || req.method === 'POST') {
      const body = parseJsonBody(req);
      if (!body) return res.status(400).json({ ok: false, error: 'Invalid JSON body.' });
      const settings = await updateSiteSettings(body);
      return res.status(200).json({ ok: true, settings });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Settings operation failed.' });
  }
}
