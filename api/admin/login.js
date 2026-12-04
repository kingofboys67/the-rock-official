// POST /api/admin/login
// Verifies ADMIN_EMAIL + ADMIN_PASSWORD_HASH (scrypt/timing-safe), enforces 5-attempt IP lockout,
// and sets an HttpOnly, Secure, SameSite=Strict HMAC-signed session cookie.

import {
  clearFailedAttempts,
  createSessionToken,
  getClientIp,
  getRateLimitState,
  isAuthConfigured,
  parseJsonBody,
  recordFailedAttempt,
  setAdminSecurityHeaders,
  setSessionCookie,
  verifyAdminCredentials
} from '../_lib/auth.js';

export default async function handler(req, res) {
  setAdminSecurityHeaders(res);

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed. Use POST.' });
  }

  if (!isAuthConfigured()) {
    return res.status(503).json({
      ok: false,
      error: 'Admin authentication is not configured. Set ADMIN_EMAIL, ADMIN_PASSWORD_HASH, and ADMIN_SESSION_SECRET.'
    });
  }

  const ip = getClientIp(req);
  const limit = getRateLimitState(ip);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    return res.status(429).json({
      ok: false,
      error: `Too many failed sign-in attempts. Locked for ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`
    });
  }

  const body = parseJsonBody(req);
  if (!body) {
    return res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
  }

  const email = String(body.email || '').trim();
  const password = String(body.password || '');

  if (!email || !password) {
    return res.status(400).json({ ok: false, error: 'Email and password are required.' });
  }

  const valid = verifyAdminCredentials(email, password);
  if (!valid) {
    const nextLimit = recordFailedAttempt(ip);
    const msg = nextLimit.blocked
      ? 'Invalid credentials. Too many failed attempts — IP temporarily locked for 15 minutes.'
      : `Invalid email or password. (${nextLimit.remaining} attempt${nextLimit.remaining === 1 ? '' : 's'} remaining)`;
    return res.status(401).json({ ok: false, error: msg });
  }

  clearFailedAttempts(ip);
  const token = createSessionToken(email);
  setSessionCookie(req, res, token);

  return res.status(200).json({
    ok: true,
    admin: { email: email.toLowerCase() }
  });
}
