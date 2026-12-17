// GET /api/admin/inbox
// Live Hostinger Mailbox Sync via IMAP (imapflow + mailparser)
//   GET /api/admin/inbox?page=1&limit=30&filter=real|all|signups|letters&search=...
//       -> Fetches up to the latest 500 envelope headers (all past + incoming emails),
//          filters & searches across the full mailbox, and returns paginated results.
//   GET /api/admin/inbox?uid=1234
//       -> Fetches and safely parses the full email body (including Reply-To so replies go straight to the fan).

import { requireAdmin } from '../_lib/auth.js';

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
  const page = Math.max(1, Number(url.searchParams.get('page') || 1));
  const limit = Math.min(50, Math.max(10, Number(url.searchParams.get('limit') || 30)));
  const filter = String(url.searchParams.get('filter') || 'real').toLowerCase();
  const search = String(url.searchParams.get('search') || '').trim().toLowerCase();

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
      socketTimeout: 15000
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
        const fromStr = parsed.from?.text || formatAddressList(msg.envelope?.from) || 'Unknown sender';
        const replyToStr = parsed.replyTo?.text || formatAddressList(msg.envelope?.replyTo) || '';
        return res.status(200).json({
          ok: true,
          configured: true,
          mailbox: cfg.user,
          email: {
            uid: msg.uid,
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
      }

      // 2. List envelopes across the mailbox (up to latest 500 messages) for full past + incoming browsing
      const mailboxTotal = client.mailbox?.exists || 0;
      if (mailboxTotal === 0) {
        return res.status(200).json({
          ok: true,
          configured: true,
          mailbox: cfg.user,
          mailboxTotal: 0,
          total: 0,
          unreadCount: 0,
          page: 1,
          limit,
          totalPages: 1,
          emails: []
        });
      }

      const maxScan = 500;
      const startSeq = Math.max(1, mailboxTotal - maxScan + 1);
      const range = `${startSeq}:${mailboxTotal}`;
      const all = [];
      for await (const msg of client.fetch(range, { uid: true, envelope: true, flags: true, internalDate: true })) {
        const unread = !msg.flags?.has('\\Seen');
        all.push({
          uid: msg.uid,
          from: formatAddressList(msg.envelope?.from) || 'Unknown sender',
          replyTo: formatAddressList(msg.envelope?.replyTo) || '',
          to: formatAddressList(msg.envelope?.to),
          subject: msg.envelope?.subject || '(No Subject)',
          date: (msg.envelope?.date || msg.internalDate || new Date()).toISOString(),
          unread
        });
      }

      all.sort((a, b) => new Date(b.date) - new Date(a.date));

      let filtered = all;
      if (filter === 'real') {
        filtered = all.filter(e => !isAutomatedSystemReport(e));
      } else if (filter === 'signups') {
        filtered = all.filter(e => /\[new fan club/i.test(e.subject));
      } else if (filter === 'letters') {
        filtered = all.filter(e => /\[fan letter\]/i.test(e.subject));
      }

      if (search) {
        filtered = filtered.filter(e =>
          `${e.from} ${e.replyTo} ${e.subject}`.toLowerCase().includes(search)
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
        mailboxTotal,
        total,
        unreadCount,
        page: safePage,
        limit,
        totalPages,
        emails: pageRows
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
