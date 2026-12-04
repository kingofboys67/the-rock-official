// POST /api/admin/logout
// Clears the signed HttpOnly admin session cookie.

import { clearSessionCookie, setAdminSecurityHeaders } from '../_lib/auth.js';

export default async function handler(req, res) {
  setAdminSecurityHeaders(res);
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed. Use POST.' });
  }
  clearSessionCookie(req, res);
  return res.status(200).json({ ok: true });
}
