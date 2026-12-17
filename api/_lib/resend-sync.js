// Historical Resend Backfill & Sync Helper (api/_lib/resend-sync.js)
// Strictly filters for dwaynejohnsonofficial.com emails, recovers all past Fan Club signups,
// fan letters, and delivery logs already sent through Resend, and idempotently upserts them into PostgreSQL.

import {
  createMember,
  createMessage,
  getExistingEmailProviderIds,
  getExistingMemberCodes,
  logEmail,
  purgeUnrelatedEmailLogs
} from './db.js';
import { RESEND_ENDPOINT } from './mailer.js';

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripTags(html) {
  return decodeHtmlEntities(
    String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanVal(v) {
  const s = String(v || '').trim();
  if (!s || s === '—' || s === '-' || s === 'N/A' || /^not provided$/i.test(s)) return '';
  return s;
}

function parseTableFields(html) {
  const fields = {};
  const rowRegex = /<tr[^>]*>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi;
  let m;
  while ((m = rowRegex.exec(String(html || ''))) !== null) {
    const key = stripTags(m[1]).toLowerCase().replace(/\s+/g, ' ').replace(/:$/, '').trim();
    const val = cleanVal(stripTags(m[2]));
    if (key) fields[key] = val;
  }
  return fields;
}

function parseNoteFromHtml(html) {
  const s = String(html || '');
  const m = s.match(/NOTE\s*\/\s*LETTER[\s\S]*?<div[^>]*>([\s\S]*?)<\/div>/i);
  if (!m) return '';
  const text = cleanVal(stripTags(m[1]));
  if (/^no personal note provided\.?$/i.test(text)) return '';
  return text;
}

function splitDetectedLocation(locStr) {
  const s = cleanVal(locStr);
  if (!s || /^unknown$/i.test(s)) return { city: '', region: '', country: '' };
  const parts = s.split(',').map(p => p.trim()).filter(Boolean);
  if (parts.length >= 3) return { city: parts[0], region: parts[1], country: parts.slice(2).join(', ') };
  if (parts.length === 2) return { city: parts[0], region: '', country: parts[1] };
  return { city: '', region: '', country: parts[0] };
}

function parseMemberCode(fields, subject, resendId) {
  const rawField = fields['member id'] || fields['application id'] || '';
  const fieldMatch = rawField.match(/(RFC-\d{4}-\d{4})/i);
  if (fieldMatch) return fieldMatch[1].toUpperCase();
  const subMatch = String(subject || '').match(/#(RFC-\d{4}-\d{4})/i);
  if (subMatch) return subMatch[1].toUpperCase();
  if (rawField) {
    const cleaned = rawField.replace(/^#/, '').split(/\s+/)[0].trim();
    if (cleaned) return cleaned.slice(0, 40);
  }
  return `RS-${String(resendId || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12).toUpperCase()}`;
}

function parseSubjectFallback(subject) {
  const m = String(subject || '').match(/^\[[^\]]+\]\s*(.+?)\s+[—–-]\s+(.+?)(?:\s*\(#[^)]+\))?$/);
  if (m) return { fullName: m[1].trim(), country: m[2].trim() };
  return { fullName: '', country: '' };
}

function isThisSiteEmail(item) {
  const from = String(item?.from || '').toLowerCase();
  const toList = Array.isArray(item?.to) ? item.to : [item?.to || ''];
  const to = toList.join(' ').toLowerCase();
  const subject = String(item?.subject || '').toLowerCase();

  // Exclude unrelated sites that may share the same Resend API key
  if (
    to.includes('jennifergarnerofficial.com') ||
    from.includes('jennifergarnerofficial.com') ||
    subject.includes('my vault') ||
    subject.includes('vertical dramas') ||
    subject.includes('cameron saffle') ||
    subject.includes('christopher t. young')
  ) {
    return false;
  }

  return (
    from.includes('dwaynejohnsonofficial.com') ||
    to.includes('dwaynejohnsonofficial.com') ||
    subject.includes('dwayne johnson') ||
    subject.includes('the rock') ||
    subject.includes('#rfc-') ||
    subject.startsWith('[new fan club') ||
    subject.startsWith('[fan letter]')
  );
}

function inferEmailType(subject) {
  const s = String(subject || '');
  if (/^\[new fan club/i.test(s)) return 'signup_admin';
  if (/^\[fan letter\]/i.test(s)) return 'letter_admin';
  if (/^\[admin test\]/i.test(s)) return 'test';
  if (/we got your letter/i.test(s)) return 'letter_receipt';
  if (/welcome to (dwayne johnson|the rock)/i.test(s)) return 'welcome';
  return 'admin_reply';
}

function isFailedLastEvent(lastEvent) {
  const ev = String(lastEvent || '').toLowerCase();
  return ev === 'bounced' || ev === 'failed' || ev === 'complained' || ev === 'canceled' || ev === 'suppressed';
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function resendFetchJson(apiKey, url, attempt = 0) {
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    }
  });
  if (res.status === 429 && attempt < 2) {
    await sleep(600 * (attempt + 1));
    return resendFetchJson(apiKey, url, attempt + 1);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `Resend API HTTP ${res.status}`);
  }
  return data;
}

export async function syncHistoricalResendData({ maxPages = 10, maxDetailFetches = 25 } = {}) {
  const apiKey = String(process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, skipped: true, reason: 'RESEND_API_KEY not configured' };
  }

  // Clean out any emails from unrelated domains that previously synced before site filtering
  const purgedUnrelated = await purgeUnrelatedEmailLogs().catch(() => 0);

  // 1. Fetch all recent emails from Resend (filtered strictly to dwaynejohnsonofficial.com)
  const allEmails = [];
  let cursor = '';
  for (let page = 0; page < maxPages; page++) {
    const qs = cursor ? `?limit=100&after=${encodeURIComponent(cursor)}` : '?limit=100';
    const resp = await resendFetchJson(apiKey, `${RESEND_ENDPOINT}${qs}`);
    const batch = Array.isArray(resp?.data) ? resp.data : [];
    if (!batch.length) break;
    for (const item of batch) {
      if (isThisSiteEmail(item)) allEmails.push(item);
    }
    if (!resp?.has_more && batch.length < 100) break;
    cursor = batch[batch.length - 1]?.id || '';
    if (!cursor) break;
  }

  if (!allEmails.length) {
    return { ok: true, scanned: 0, purgedUnrelated, syncedMembers: 0, syncedMessages: 0, syncedEmails: 0, remainingToDetail: 0 };
  }

  const [existingIds, existingMemberCodes] = await Promise.all([
    getExistingEmailProviderIds(),
    getExistingMemberCodes()
  ]);

  let syncedMembers = 0;
  let syncedMessages = 0;
  let syncedEmails = 0;
  let detailFetches = 0;
  let remainingToDetail = 0;

  // 2. Process newest-first: recover members & letters from admin notifications (and any orphan welcome emails)
  for (const item of allEmails) {
    const resendId = String(item.id || '').trim();
    if (!resendId) continue;
    const alreadyLogged = existingIds.has(resendId);
    const subject = String(item.subject || '');
    const emailType = inferEmailType(subject);
    const isAdminSignup = emailType === 'signup_admin';
    const isAdminLetter = emailType === 'letter_admin';
    const isWelcome = emailType === 'welcome';
    const createdAt = item.created_at || new Date().toISOString();
    const toAddr = Array.isArray(item.to) ? String(item.to[0] || '') : String(item.to || '');
    const failed = isFailedLastEvent(item.last_event);

    let detailSucceeded = true;

    const welcomeCodeMatch = isWelcome ? subject.match(/#(RFC-\d{4}-\d{4})/i) : null;
    const isOrphanWelcome = Boolean(
      isWelcome &&
      welcomeCodeMatch &&
      !existingMemberCodes.has(welcomeCodeMatch[1].toUpperCase())
    );

    if ((!alreadyLogged && (isAdminSignup || isAdminLetter)) || isOrphanWelcome) {
      if (detailFetches >= maxDetailFetches) {
        remainingToDetail++;
        continue;
      }
      detailFetches++;
      try {
        if (detailFetches > 1) await sleep(220);
        const detail = await resendFetchJson(apiKey, `${RESEND_ENDPOINT}/${encodeURIComponent(resendId)}`);
        const html = detail?.html || '';
        const fields = parseTableFields(html);
        const subFallback = parseSubjectFallback(subject);
        const replyTo = Array.isArray(detail?.reply_to) ? String(detail.reply_to[0] || '') : String(detail?.reply_to || '');

        if (isOrphanWelcome) {
          const appId = welcomeCodeMatch[1].toUpperCase();
          const nameMatch = html.match(/OFFICIAL MEMBER PASS[\s\S]*?<div[^>]*>([\s\S]*?)<\/div>/i);
          const fullName = cleanVal(nameMatch ? stripTags(nameMatch[1]) : '') || toAddr.split('@')[0] || 'Fan Club Member';
          const member = await createMember({
            member_code: appId,
            full_name: fullName,
            email: toAddr || 'unknown@dwaynejohnsonofficial.com',
            phone: '',
            country: '',
            referrer: 'Resend History',
            status: 'active',
            created_at: detail?.created_at || createdAt
          });
          if (member) {
            syncedMembers++;
            existingMemberCodes.add(appId);
          }
        } else {
          const appId = parseMemberCode(fields, subject, resendId);
          const fullName = fields['full name'] || fields['name'] || subFallback.fullName || 'Fan Club Member';
          const email = fields['email address'] || fields['email'] || replyTo || '';
          const phone = fields['phone number (compulsory)'] || fields['phone number'] || fields['phone'] || '';
          const ageRaw = fields['age'] || '';
          const ageMatch = ageRaw.match(/\d{1,3}/);
          const age = ageMatch ? Number(ageMatch[0]) : null;
          const country = fields['location (where from)'] || fields['country / city'] || fields['location'] || fields['country'] || subFallback.country || '';
          const detected = splitDetectedLocation(fields['detected signup location'] || '');
          const deviceType = fields['device type'] || 'Desktop';
          const instagram = fields['instagram / social handle'] || fields['instagram'] || '';
          const favoriteEra = fields['favorite career era / film'] || fields['favorite era'] || fields['favorite film'] || '';
          const cardStyle = fields['card style / topic'] || fields['card style'] || 'volt';
          const mayShare = /^yes|true|1$/i.test(fields['permission to share'] || '');
          const note = parseNoteFromHtml(html);
          const submittedAt = fields['submitted at (utc)'] || detail?.created_at || createdAt;
          const validCreatedAt = !isNaN(new Date(submittedAt).getTime()) ? new Date(submittedAt).toISOString() : createdAt;

          if (isAdminLetter) {
            const msg = await createMessage({
              application_id: appId,
              name: fullName,
              email: email || 'unknown@dwaynejohnsonofficial.com',
              phone,
              country: country || detected.country || '',
              subject: favoriteEra || 'Fan Letter',
              message: note || '(No message text)',
              may_share: mayShare,
              created_at: validCreatedAt
            });
            if (msg) syncedMessages++;
          } else {
            const member = await createMember({
              member_code: appId,
              full_name: fullName,
              email: email || 'unknown@dwaynejohnsonofficial.com',
              phone,
              age: Number.isInteger(age) && age >= 13 && age <= 120 ? age : null,
              location: country,
              country,
              selected_country: country,
              signup_city: detected.city,
              signup_region: detected.region,
              signup_country: detected.country,
              device_type: deviceType,
              referrer: 'Resend History',
              instagram,
              favorite_movie: favoriteEra,
              card_style: cardStyle,
              note,
              status: 'active',
              ip_country: detected.country,
              created_at: validCreatedAt
            });
            if (member) {
              syncedMembers++;
              existingMemberCodes.add(appId.toUpperCase());
            }
          }
        }
      } catch (err) {
        detailSucceeded = false;
        console.warn(`[resend-sync] Failed to parse email ${resendId}:`, err?.message || err);
      }
    }

    if (!alreadyLogged && detailSucceeded) {
      const savedLog = await logEmail({
        recipient_email: toAddr || 'unknown',
        email_type: emailType,
        subject: subject || '(No Subject)',
        status: failed ? 'failed' : 'sent',
        error_message: failed ? `Resend status: ${item.last_event}` : '',
        provider: 'resend',
        provider_message_id: resendId,
        created_at: createdAt
      });
      if (savedLog) {
        syncedEmails++;
        existingIds.add(resendId);
      }
    }
  }

  return {
    ok: true,
    scanned: allEmails.length,
    purgedUnrelated,
    syncedMembers,
    syncedMessages,
    syncedEmails,
    remainingToDetail
  };
}
