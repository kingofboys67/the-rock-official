// Vercel Serverless Function: POST /api/fan-club
// Dwayne Johnson Official Fan Club:
//   - Strictly validates compulsory Phone Number (7–15 digits) on all Fan Club signups (HTTP 400 if invalid/missing)
//   - Automatically resolves real signup geolocation (city, region, country, device_type, referrer)
//   - Persists members/messages and email delivery logs into persistent PostgreSQL
//   - Sends highlighted Admin email alert + Welcome Pass auto-reply via Resend / Hostinger SMTP

import {
  buildAdminHostingerEmailHtml,
  buildApplicantCanvaEmailHtml,
  CLUB,
  DEFAULT_FROM_ADDRESS,
  dispatchEmail,
  getMailConfig,
  getSiteUrl
} from './_lib/mailer.js';
import { createMember, createMessage, getSiteSettings, logEmail } from './_lib/db.js';
import { formatLocationLabel, resolveRequestGeo } from './_lib/geo.js';

// Per-instance sliding-window rate limit (max 5 submissions per 10 minutes per IP)
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 5;
const ipHits = new Map();

function isRateLimited(ip) {
  if (!ip) return false;
  const now = Date.now();
  const prev = (ipHits.get(ip) || []).filter(ts => now - ts < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX) {
    ipHits.set(ip, prev);
    return true;
  }
  prev.push(now);
  ipHits.set(ip, prev);
  if (ipHits.size > 2000) {
    for (const [k, arr] of ipHits) {
      if (!arr.some(ts => now - ts < RATE_WINDOW_MS)) ipHits.delete(k);
    }
  }
  return false;
}

function resolveAllowedOrigin(reqOrigin) {
  if (!reqOrigin) return '';
  try {
    const u = new URL(reqOrigin);
    const host = u.hostname.toLowerCase();
    const configured = getSiteUrl();
    const configuredHost = configured ? new URL(configured).hostname.toLowerCase() : '';
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === 'dwaynejohnsonofficial.com' ||
      host === 'www.dwaynejohnsonofficial.com' ||
      (configuredHost && (host === configuredHost || host === `www.${configuredHost}`)) ||
      host.endsWith('.vercel.app')
    ) {
      return u.origin;
    }
  } catch {}
  return null;
}

const clip = (v, n) => String(v ?? '').trim().slice(0, n);

export function isValidPhoneNumber(phone) {
  const s = String(phone || '').trim();
  if (!s || !/^[+]?[\d\s\-().]{7,30}$/.test(s)) return false;
  const digits = s.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

function generateApplicationId(seedNumber) {
  if (seedNumber && /^\d+$/.test(String(seedNumber))) {
    return `RFC-2026-${String(seedNumber).slice(-4).padStart(4, '0')}`;
  }
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `RFC-2026-${rand}`;
}

export default async function handler(req, res) {
  const reqOrigin = req.headers?.origin || '';
  const allowedOrigin = resolveAllowedOrigin(reqOrigin);
  if (reqOrigin && allowedOrigin === null) {
    return res.status(403).json({ ok: false, error: 'Cross-origin requests are not allowed.' });
  }
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed. Use POST.' });

  const clientIp = String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || '')
    .split(',')[0]
    .trim();
  if (isRateLimited(clientIp)) {
    return res.status(429).json({
      ok: false,
      error: 'Too many submissions in a short time. Please wait a few minutes and try again.'
    });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); }
    catch { return res.status(400).json({ ok: false, error: 'Invalid JSON payload.' }); }
  }

  // Honeypot spam protection
  if (body.website || body._gotcha || body.honeypot) {
    return res.status(200).json({ ok: true, applicationId: 'RFC-2026-0000', status: 'filtered' });
  }

  const fullName = clip(body.fullName || body.name, 60);
  const email = clip(body.email, 120);
  const phone = clip(body.phone || body.tel || body.phoneNumber, 40);
  const country = clip(body.country || body.city || body.from, 60);
  const instagram = clip(body.instagram || body.social, 50);
  const favoriteEra = clip(body.favoriteEra || body.favouriteMovie || body.movie || body.topic, 80);
  const message = clip(body.message || body.note, 4000);
  const submissionType = clip(body.submissionType || body.type || 'Fan Club Membership', 80);
  const cardStyle = clip(body.cardStyle || body.style || body.to || 'Field', 80);
  const mayShare = String(body.mayShare || (body.share ? 'yes' : 'no')).trim();
  const memberNumber = clip(body.memberNumber, 20);
  const isLetter = /letter/i.test(submissionType);

  if (!fullName) {
    return res.status(400).json({ ok: false, error: 'Full Name is required.' });
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ ok: false, error: 'A valid Email Address is required.' });
  }
  // Strictly compulsory Phone Number enforcement on all Fan Club signups
  if (!isLetter) {
    if (!phone) {
      return res.status(400).json({ ok: false, error: 'Phone Number is strictly required to join the Fan Club.' });
    }
    if (!isValidPhoneNumber(phone)) {
      return res.status(400).json({
        ok: false,
        error: 'Please enter a valid Phone Number (at least 7 digits; international + codes, spaces, dashes, and parentheses are allowed).'
      });
    }
    if (!country) {
      return res.status(400).json({ ok: false, error: 'Country / City is required.' });
    }
  }

  // Respect live Fan Club open/closed switch from site_settings (never blocks contact letters)
  if (!isLetter) {
    try {
      const settings = await getSiteSettings();
      if (settings && settings.fanclub_signups_open === false) {
        return res.status(403).json({
          ok: false,
          error: 'Fan Club sign-ups are temporarily paused. Please check back shortly.'
        });
      }
    } catch {}
  }

  const applicationId = /^RFC-\d{4}-\d{4}$/.test(body.applicationId || '')
    ? body.applicationId
    : generateApplicationId(body.memberNumber);
  const firstName = fullName.split(/\s+/)[0] || fullName;
  const timestamp = new Date().toISOString();

  // Resolve real signup geolocation + device + referrer automatically
  const geo = await resolveRequestGeo(req, { allowIpFallback: true });
  const signupLocation = formatLocationLabel(geo);

  // 1. Persist member or message into database cleanly
  const dbPersistPromise = (async () => {
    try {
      if (isLetter) {
        await createMessage({
          application_id: applicationId,
          name: fullName,
          email,
          country: country || signupLocation,
          subject: favoriteEra || submissionType || 'Fan Letter',
          message: message || '(No message text)',
          may_share: /^yes|true|1$/i.test(mayShare)
        });
      } else {
        await createMember({
          member_code: applicationId,
          full_name: fullName,
          email,
          phone,
          country,
          selected_country: country,
          signup_city: geo.city,
          signup_region: geo.region,
          signup_country: geo.country,
          device_type: geo.device_type,
          referrer: body.referrer || geo.referrer,
          instagram,
          favorite_movie: favoriteEra,
          card_style: cardStyle,
          note: message,
          status: 'active',
          ip_country: geo.country
        });
      }
    } catch (err) {
      console.warn('[fan-club] DB persist warning:', err?.message || err);
    }
  })();

  const mailCfg = getMailConfig();
  const adminHtml = buildAdminHostingerEmailHtml({
    applicationId,
    memberNumber,
    submissionType,
    fullName,
    email,
    phone,
    country,
    signupLocation,
    deviceType: geo.device_type,
    instagram,
    favoriteEra,
    message,
    cardStyle,
    mayShare,
    timestamp
  });
  const applicantHtml = buildApplicantCanvaEmailHtml({
    applicationId,
    fullName,
    firstName,
    phone,
    country,
    instagram,
    favoriteEra,
    message,
    submissionType
  });

  const adminSubject = isLetter
    ? `[Fan letter] ${fullName} — ${country || 'no city'} (#${applicationId})`
    : `[New fan club member] ${fullName} — ${country} (#${applicationId})`;
  const applicantSubject = isLetter
    ? `${CLUB}: we got your letter`
    : `Welcome to ${CLUB} (#${applicationId})`;

  if (!mailCfg.configured) {
    await dbPersistPromise;
    return res.status(503).json({
      ok: false,
      error: 'Email is not set up yet (configure RESEND_API_KEY or HOSTINGER_SMTP_USER/PASS, plus FANCLUB_INBOX).',
      applicationId
    });
  }

  const adminRecipients = [...new Set([mailCfg.inbox, DEFAULT_FROM_ADDRESS].filter(Boolean))];
  const adminPayload = {
    to: adminRecipients[0],
    cc: mailCfg.resendApiKey && adminRecipients.length > 1 ? adminRecipients.slice(1) : undefined,
    replyTo: email,
    subject: adminSubject,
    html: adminHtml,
    email_type: isLetter ? 'letter_admin' : 'signup_admin'
  };
  const applicantPayload = {
    to: email,
    replyTo: mailCfg.inbox,
    subject: applicantSubject,
    html: applicantHtml,
    email_type: isLetter ? 'letter_receipt' : 'welcome'
  };

  const [adminResult, applicantResult] = await Promise.all([
    dispatchEmail(adminPayload),
    dispatchEmail(applicantPayload),
    dbPersistPromise
  ]);

  // 2. Log both email attempts (sent or failed) to `email_logs`
  await Promise.all([
    logEmail({
      recipient_email: adminPayload.to,
      email_type: adminPayload.email_type,
      subject: adminSubject,
      status: adminResult.ok ? 'sent' : 'failed',
      error_message: adminResult.error || '',
      provider: adminResult.provider,
      provider_message_id: adminResult.messageId || '',
      retry_payload: adminPayload
    }).catch(e => console.warn('[fan-club] admin email_log warning:', e?.message || e)),
    logEmail({
      recipient_email: applicantPayload.to,
      email_type: applicantPayload.email_type,
      subject: applicantSubject,
      status: applicantResult.ok ? 'sent' : 'failed',
      error_message: applicantResult.error || '',
      provider: applicantResult.provider,
      provider_message_id: applicantResult.messageId || '',
      retry_payload: applicantPayload
    }).catch(e => console.warn('[fan-club] applicant email_log warning:', e?.message || e))
  ]);

  if (!adminResult.ok && !applicantResult.ok) {
    return res.status(502).json({
      ok: false,
      error: adminResult.error || applicantResult.error || 'Email dispatch failed.',
      applicationId,
      details: {
        adminStatus: adminResult.status,
        applicantStatus: applicantResult.status
      }
    });
  }

  return res.status(200).json({
    ok: true,
    applicationId,
    timestamp,
    hostingerDelivered: adminResult.ok,
    autoReplyDelivered: applicantResult.ok,
    location: signupLocation,
    applicant: {
      fullName,
      firstName,
      email,
      phone,
      country,
      signupLocation,
      instagram,
      favoriteEra,
      status: 'MEMBER'
    }
  });
}
