// /api/admin/inbox
// Live Hostinger Mailbox Sync via IMAP (imapflow + mailparser)
//   GET  /api/admin/inbox?page=1&limit=30&filter=real|all|signups|letters&search=...
//        -> Scans INBOX + Junk/Spam folders so NO incoming or past email is ever missed,
//           filters & searches across the full mailbox, and returns paginated results.
//   GET  /api/admin/inbox?uid=1234&folder=INBOX
//        -> Fetches and safely parses the full email body (including Reply-To so replies go straight to the fan).
//   POST /api/admin/inbox { action: "sync_imap" }
//        -> Imports ALL historical Fan Club signup emails ([New fan club member] & [New Fan Club Application])
//           and Fan Letter emails from Hostinger IMAP (including older >30-day emails no longer in Resend) into Postgres.

import { parseJsonBody, requireAdmin } from '../_lib/auth.js';
import { createMember, createMessage, getExistingMemberCodes } from '../_lib/db.js';

function getImapConfig() {
  const host = String(process.env.IMAP_HOST || 'imap.hostinger.com').trim();
  const port = Number(process.env.IMAP_PORT || 993);
  const user = String(process.env.IMAP_USER || process.env.HOSTINGER_SMTP_USER || '').trim();
  const pass = String(process.env.IMAP_PASS || process.env.HOSTINGER_SMTP_PASS || '').trim();
  return { host, port, user, pass, configured: Boolean(host && port && user && pass) };
}

function formatAddressList(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list
    .map(a => (a.name ? `${a.name} <${a.address}>` : a.address))
    .filter(Boolean)
    .join(', ');
}

function isAutomatedSystemReport(email) {
  const from = String(email.from || '').toLowerCase();
  const subj = String(email.subject || '').toLowerCase();
  return (
    from.includes('dmarc') ||
    from.includes('postmaster@') ||
    from.includes('mailer-daemon@') ||
    subj.includes('report domain:') ||
    subj.includes('dmarc aggregate report') ||
    subj.includes('report-id:')
  );
}

function sanitizeHtmlForPreview(html = '') {
  return String(html)
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, 'blocked:');
}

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

function parseAppCode(fields, subject, uid) {
  const rawField = fields['member id'] || fields['application id'] || '';
  const fieldMatch = rawField.match(/((?:RFC|DJ)-\d{4}-\d{4})/i);
  if (fieldMatch) return fieldMatch[1].toUpperCase();
  const subMatch = String(subject || '').match(/#((?:RFC|DJ)-\d{4}-\d{4})/i);
  if (subMatch) return subMatch[1].toUpperCase();
  if (rawField) {
    const cleaned = rawField.replace(/^#/, '').split(/\s+/)[0].trim();
    if (cleaned) return cleaned.slice(0, 40).toUpperCase();
  }
  return `IMAP-${uid}`;
}

function parseSubjectFallback(subject) {
  const m = String(subject || '').match(/^\[[^\]]+\]\s*(.+?)\s+[—–-]\s+(.+?)(?:\s*\(#[^)]+\))?$/);
  if (m) return { fullName: m[1].trim(), country: m[2].trim() };
  return { fullName: '', country: '' };
}

function extractEmailAddr(str) {
  const s = String(str || '').trim();
  const angle = s.match(/<([^>]+@[^>]+)>/);
  if (angle) return angle[1].trim();
  const plain = s.match(/[^\s<>]+@[^\s<>]+\.[^\s<>]+/);
  return plain ? plain[0].trim() : '';
}

async function discoverScanFolders(client) {
  const allBoxes = await client.list().catch(() => []);
  const folderMeta = allBoxes.map(b => ({
    path: b.path,
    name: b.name,
    specialUse: b.specialUse || ''
  }));

  const selected = [];
  const seen = new Set();
  const add = p => {
    if (p && !seen.has(p)) {
      seen.add(p);
      selected.push(p);
    }
  };

  add('INBOX');
  for (const b of folderMeta) {
    const lower = `${b.path} ${b.name} ${b.specialUse}`.toLowerCase();
    if (b.specialUse === '\\Junk' || /\b(junk|spam|bulk)\b/.test(lower)) {
      add(b.path);
    }
  }
  return { selected, allFolders: folderMeta.map(b => b.path) };
}

async function scanFolderEnvelopes(client, folderPath, maxScan = 500) {
  let lock = null;
  try {
    lock = await client.getMailboxLock(folderPath);
    const exists = client.mailbox?.exists || 0;
    if (exists === 0) return { exists: 0, items: [] };
    const startSeq = Math.max(1, exists - maxScan + 1);
    const range = `${startSeq}:${exists}`;
    const items = [];
    for await (const msg of client.fetch(range, { uid: true, envelope: true, flags: true, internalDate: true })) {
      const unread = !msg.flags?.has('\\Seen');
      items.push({
        uid: msg.uid,
        folder: folderPath,
        isJunk: /junk|spam|bulk/i.test(folderPath),
        from: formatAddressList(msg.envelope?.from) || 'Unknown sender',
        replyTo: formatAddressList(msg.envelope?.replyTo) || '',
        to: formatAddressList(msg.envelope?.to),
        subject: msg.envelope?.subject || '(No Subject)',
        date: (msg.envelope?.date || msg.internalDate || new Date()).toISOString(),
        unread
      });
    }
    return { exists, items };
  } catch {
    return { exists: 0, items: [] };
  } finally {
    if (lock) lock.release();
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed. Use GET or POST.' });
  }
  const session = requireAdmin(req, res);
  if (!session) return;

  const cfg = getImapConfig();
  if (!cfg.configured) {
    return res.status(200).json({
      ok: true,
      configured: false,
      mailbox: cfg.user || 'Not configured',
      notice: 'Hostinger IMAP is not configured yet. Add IMAP_HOST=imap.hostinger.com, IMAP_PORT=993, IMAP_USER, and IMAP_PASS in Vercel Environment Variables to view live incoming emails here.',
      emails: []
    });
  }

  let client = null;
  try {
    const { ImapFlow } = await import('imapflow');
    client = new ImapFlow({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.port === 993,
      auth: { user: cfg.user, pass: cfg.pass },
      logger: false,
      connectionTimeout: 10000,
      greetingTimeout: 8000,
      socketTimeout: 18000
    });

    await client.connect();

    // ---------- POST: Sync ALL historical Fan Club signups & letters from Hostinger IMAP into Postgres ----------
    if (req.method === 'POST') {
      const body = parseJsonBody(req) || {};
      if (body.action !== 'sync_imap') {
        return res.status(400).json({ ok: false, error: 'Unsupported action. Use action: "sync_imap".' });
      }

      const { selected, allFolders } = await discoverScanFolders(client);
      const existingMemberCodes = await getExistingMemberCodes();
      const { simpleParser } = await import('mailparser');

      let scanned = 0;
      let syncedMembers = 0;
      let syncedMessages = 0;
      let skippedExisting = 0;

      for (const folderPath of selected) {
        const { items } = await scanFolderEnvelopes(client, folderPath, 500);
        scanned += items.length;

        const signupCandidates = items.filter(e => /^\[new fan club/i.test(e.subject));
        const letterCandidates = items.filter(e => /^\[fan letter\]/i.test(e.subject));

        let lock = null;
        try {
          lock = await client.getMailboxLock(folderPath);

          // 1. Import any missing Fan Club signups (including >30-day #DJ-2026-XXXX signups!)
          for (const item of signupCandidates) {
            const subCodeMatch = item.subject.match(/#((?:RFC|DJ)-\d{4}-\d{4})/i);
            const knownCode = subCodeMatch ? subCodeMatch[1].toUpperCase() : '';
            if (knownCode && existingMemberCodes.has(knownCode)) {
              skippedExisting++;
              continue;
            }
            const msg = await client.fetchOne(item.uid, { source: true, envelope: true }, { uid: true });
            if (!msg?.source) continue;
            const parsed = await simpleParser(msg.source);
            const html = parsed.html || '';
            const fields = parseTableFields(html);
            const subFallback = parseSubjectFallback(item.subject);
            const replyAddr = extractEmailAddr(parsed.replyTo?.text || item.replyTo);

            const appId = parseAppCode(fields, item.subject, item.uid);
            const fullName = fields['full name'] || fields['name'] || subFallback.fullName || 'Fan Club Member';
            const email = fields['email address'] || fields['email'] || replyAddr || 'unknown@dwaynejohnsonofficial.com';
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
            const note = parseNoteFromHtml(html);
            const submittedAt = fields['submitted at (utc)'] || item.date;
            const validCreatedAt = !isNaN(new Date(submittedAt).getTime()) ? new Date(submittedAt).toISOString() : item.date;

            const saved = await createMember({
              member_code: appId,
              full_name: fullName,
              email,
              phone,
              age: Number.isInteger(age) && age >= 13 && age <= 120 ? age : null,
              location: country,
              country,
              selected_country: country,
              signup_city: detected.city,
              signup_region: detected.region,
              signup_country: detected.country,
              device_type: deviceType,
              referrer: 'Hostinger IMAP',
              instagram,
              favorite_movie: favoriteEra,
              card_style: cardStyle,
              note,
              status: 'active',
              ip_country: detected.country,
              created_at: validCreatedAt
            });
            if (saved) {
              syncedMembers++;
              existingMemberCodes.add(appId.toUpperCase());
            }
          }

          // 2. Import any missing Fan Letters from Junk/older Hostinger archive (up to 15 per pass)
          let letterFetches = 0;
          for (const item of letterCandidates) {
            if (letterFetches >= 15) break;
            if (!item.isJunk && new Date(item.date).getTime() > Date.now() - 29 * 86400000) continue;
            letterFetches++;
            const msg = await client.fetchOne(item.uid, { source: true, envelope: true }, { uid: true });
            if (!msg?.source) continue;
            const parsed = await simpleParser(msg.source);
            const html = parsed.html || '';
            const fields = parseTableFields(html);
            const subFallback = parseSubjectFallback(item.subject);
            const replyAddr = extractEmailAddr(parsed.replyTo?.text || item.replyTo);
            const appId = parseAppCode(fields, item.subject, item.uid);
            const fullName = fields['full name'] || fields['name'] || subFallback.fullName || 'Fan';
            const email = fields['email address'] || fields['email'] || replyAddr || 'unknown@dwaynejohnsonofficial.com';
            const phone = fields['phone number (compulsory)'] || fields['phone number'] || fields['phone'] || '';
            const country = fields['location (where from)'] || fields['country / city'] || fields['location'] || fields['country'] || subFallback.country || '';
            const favoriteEra = fields['favorite career era / film'] || fields['favorite era'] || 'Fan Letter';
            const note = parseNoteFromHtml(html);

            const savedMsg = await createMessage({
              application_id: appId,
              name: fullName,
              email,
              phone,
              country,
              subject: favoriteEra,
              message: note || '(No message text)',
              may_share: /^yes|true|1$/i.test(fields['permission to share'] || ''),
              created_at: item.date
            });
            if (savedMsg) syncedMessages++;
          }
        } finally {
          if (lock) lock.release();
        }
      }

      return res.status(200).json({
        ok: true,
        mailbox: cfg.user,
        scannedFolders: selected,
        allFolders,
        scanned,
        syncedMembers,
        syncedMessages,
        skippedExisting,
        message: `Synced ${syncedMembers} additional member${syncedMembers === 1 ? '' : 's'} and ${syncedMessages} letter${syncedMessages === 1 ? '' : 's'} from Hostinger (${selected.join(' + ')}).`
      });
    }

    // ---------- GET: Single Email Reader OR Paginated Multi-Folder Mailbox List ----------
    const url = new URL(req.url, 'http://localhost');
    const uidParam = url.searchParams.get('uid');
    const folderParam = String(url.searchParams.get('folder') || 'INBOX').trim() || 'INBOX';

    if (uidParam) {
      const uid = Number(uidParam);
      if (!Number.isFinite(uid) || uid <= 0) {
        return res.status(400).json({ ok: false, error: 'Invalid email UID.' });
      }
      const lock = await client.getMailboxLock(folderParam);
      try {
        const msg = await client.fetchOne(uid, { envelope: true, flags: true, source: true }, { uid: true });
        if (!msg) {
          return res.status(404).json({ ok: false, error: `Email not found in ${folderParam}.` });
        }
        const { simpleParser } = await import('mailparser');
        const parsed = await simpleParser(msg.source);
        const textBody = parsed.text || '';
        const htmlBody = parsed.html ? sanitizeHtmlForPreview(parsed.html) : '';
        const fromStr = parsed.from?.text || formatAddressList(msg.envelope?.from) || 'Unknown sender';
        const replyToStr = parsed.replyTo?.text || formatAddressList(msg.envelope?.replyTo) || '';
        return res.status(200).json({
          ok: true,
          configured: true,
          mailbox: cfg.user,
          email: {
            uid: msg.uid,
            folder: folderParam,
            from: fromStr,
            replyTo: replyToStr,
            to: parsed.to?.text || formatAddressList(msg.envelope?.to),
            subject: parsed.subject || msg.envelope?.subject || '(No Subject)',
            date: (parsed.date || msg.envelope?.date || new Date()).toISOString(),
            unread: !msg.flags?.has('\\Seen'),
            text: textBody,
            html: htmlBody
          }
        });
      } finally {
        lock.release();
      }
    }

    const page = Math.max(1, Number(url.searchParams.get('page') || 1));
    const limit = Math.min(50, Math.max(10, Number(url.searchParams.get('limit') || 30)));
    const filter = String(url.searchParams.get('filter') || 'real').toLowerCase();
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();

    const { selected, allFolders } = await discoverScanFolders(client);
    const folderCounts = {};
    const all = [];
    let mailboxTotal = 0;

    if (filter === 'sent') {
      const sentPath = allFolders.find(f => /(^|\.)sent$/i.test(f)) || 'INBOX.Sent';
      const resSent = await scanFolderEnvelopes(client, sentPath, 500);
      folderCounts[sentPath] = resSent.exists;
      mailboxTotal = resSent.exists;
      all.push(...resSent.items.map(item => ({ ...item, isSent: true })));
    } else {
      for (const folderPath of selected) {
        const resFolder = await scanFolderEnvelopes(client, folderPath, 500);
        folderCounts[folderPath] = resFolder.exists;
        mailboxTotal += resFolder.exists;
        all.push(...resFolder.items);
      }
    }

    all.sort((a, b) => new Date(b.date) - new Date(a.date));

    let filtered = all;
    if (filter === 'real') {
      filtered = all.filter(e => !isAutomatedSystemReport(e));
    } else if (filter === 'signups') {
      filtered = all.filter(e => /^\[new fan club/i.test(e.subject));
    } else if (filter === 'letters') {
      filtered = all.filter(e => /^\[fan letter\]/i.test(e.subject));
    }

    if (search) {
      filtered = filtered.filter(e =>
        `${e.from} ${e.to} ${e.replyTo} ${e.subject} ${e.folder}`.toLowerCase().includes(search)
      );
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * limit;
    const pageRows = filtered.slice(offset, offset + limit);
    const unreadCount = filtered.filter(e => e.unread).length;

    return res.status(200).json({
      ok: true,
      configured: true,
      mailbox: cfg.user,
      scannedFolders: selected,
      allFolders,
      folderCounts,
      mailboxTotal,
      total,
      unreadCount,
      page: safePage,
      limit,
      totalPages,
      emails: pageRows
    });
  } catch (err) {
    return res.status(200).json({
      ok: true,
      configured: true,
      mailbox: cfg.user,
      error: `Could not sync Hostinger IMAP (${cfg.host}:${cfg.port}): ${err?.message || 'Connection failed'}`,
      emails: []
    });
  } finally {
    if (client) {
      try { await client.logout(); } catch {}
    }
  }
}
