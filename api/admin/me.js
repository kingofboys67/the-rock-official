// GET /api/admin/me
// Validates the active HttpOnly session cookie server-side.

import { requireAdmin } from '../_lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed. Use GET.' });
  }
  const session = requireAdmin(req, res);
  if (!session) return;
  return res.status(200).json({
    ok: true,
    admin: {
      email: session.email,
      expiresAt: new Date(session.exp * 1000).toISOString()
    }
  });
}
