// GET /api/admin/inbox
// Live Hostinger Mailbox Sync via IMAP (imapflow + mailparser)
//   GET /api/admin/inbox           -> Lists latest 25 incoming emails (From, Subject, Date, Unread badge)
//   GET /api/admin/inbox?uid=1234  -> Fetches and safely parses the full email body for click-to-read
//
// Env:
//   IMAP_HOST (default: imap.hostinger.com)
//   IMAP_PORT (default: 993)
//   IMAP_USER (e.g. contact@dwaynejohnsonofficial.com)
//   IMAP_PASS (Hostinger mailbox password)

import { requireAdmin } from '../_lib/auth.js';

function getImapConfig() {
  const host = String(process.env.IMAP_HOST || 'imap.hostinger.com').trim();
  const port = Number(process.env.IMAP_PORT || 993);
  const user = String(process.env.IMAP_USER || process.env.HOSTINGER_SMTP_USER || '').trim();
  const pass = String(process.env.IMAP_PASS || process.env.HOSTINGER_SMTP_PASS || '').trim();
  return { host, port, user, pass, configured: Boolean(host && port && user && pass) };
}

function formatAddressList(list) {
  if (!Array.isArray(list) || !list.length) return 'Unknown sender';
  return list
    .map(a => (a.name ? `${a.name} <${a.address}>` : a.address))
    .filter(Boolean)
    .join(', ');
}

function sanitizeHtmlForPreview(html = '') {
  return String(html)
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, 'blocked:');
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed. Use GET.' });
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

  const url = new URL(req.url, 'http://localhost');
  const uidParam = url.searchParams.get('uid');
  const limit = Math.min(40, Math.max(5, Number(url.searchParams.get('limit') || 25)));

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
      socketTimeout: 12000
    });

    await client.connect();
    const lock = await client.getMailboxLock('INBOX');

    try {
      // 1. Fetch full email body for a single message (?uid=...)
      if (uidParam) {
        const uid = Number(uidParam);
        if (!Number.isFinite(uid) || uid <= 0) {
          return res.status(400).json({ ok: false, error: 'Invalid email UID.' });
        }
        const msg = await client.fetchOne(uid, { envelope: true, flags: true, source: true }, { uid: true });
        if (!msg) {
          return res.status(404).json({ ok: false, error: 'Email not found in INBOX.' });
        }
        const { simpleParser } = await import('mailparser');
        const parsed = await simpleParser(msg.source);
        const textBody = parsed.text || '';
        const htmlBody = parsed.html ? sanitizeHtmlForPreview(parsed.html) : '';
        return res.status(200).json({
          ok: true,
          configured: true,
          mailbox: cfg.user,
          email: {
            uid: msg.uid,
            from: parsed.from?.text || formatAddressList(msg.envelope?.from),
            to: parsed.to?.text || formatAddressList(msg.envelope?.to),
            subject: parsed.subject || msg.envelope?.subject || '(No Subject)',
            date: (parsed.date || msg.envelope?.date || new Date()).toISOString(),
            unread: !msg.flags?.has('\\Seen'),
            text: textBody,
            html: htmlBody
          }
        });
      }

      // 2. List latest N incoming emails from Hostinger INBOX
      const total = client.mailbox?.exists || 0;
      if (total === 0) {
        return res.status(200).json({
          ok: true,
          configured: true,
          mailbox: cfg.user,
          total: 0,
          unreadCount: 0,
          emails: []
        });
      }

      const startSeq = Math.max(1, total - limit + 1);
      const range = `${startSeq}:${total}`;
      const emails = [];
      for await (const msg of client.fetch(range, { uid: true, envelope: true, flags: true, internalDate: true })) {
        const unread = !msg.flags?.has('\\Seen');
        emails.push({
          uid: msg.uid,
          from: formatAddressList(msg.envelope?.from),
          to: formatAddressList(msg.envelope?.to),
          subject: msg.envelope?.subject || '(No Subject)',
          date: (msg.envelope?.date || msg.internalDate || new Date()).toISOString(),
          unread
        });
      }

      emails.sort((a, b) => new Date(b.date) - new Date(a.date));
      const unreadCount = emails.filter(e => e.unread).length;

      return res.status(200).json({
        ok: true,
        configured: true,
        mailbox: cfg.user,
        total,
        unreadCount,
        emails
      });
    } finally {
      lock.release();
    }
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
