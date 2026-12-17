// /api/admin/emails
// GET  -> Full log of automated emails (status filter, search, delivery rate summary)
// POST -> action: "retry" | "send_test" | "sync_resend"

import { parseJsonBody, requireAdmin } from '../_lib/auth.js';
import { getEmailLogById, listEmailLogs, logEmail } from '../_lib/db.js';
import { buildTestEmailHtml, dispatchEmail, getMailConfig } from '../_lib/mailer.js';
import { syncHistoricalResendData } from '../_lib/resend-sync.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  const url = new URL(req.url, 'http://localhost');

  try {
    if (req.method === 'GET') {
      const status = url.searchParams.get('status') || 'all';
      const search = url.searchParams.get('search') || '';
      const limit = Number(url.searchParams.get('limit') || 200);
      const data = await listEmailLogs({ status, search, limit });
      const cfg = getMailConfig();
      return res.status(200).json({
        ok: true,
        ...data,
        config: {
          configured: cfg.configured,
          provider: cfg.provider,
          inbox: cfg.inbox,
          sender: cfg.fromAddr
        }
      });
    }

    if (req.method === 'POST') {
      const body = parseJsonBody(req);
      if (!body || !body.action) {
        return res.status(400).json({ ok: false, error: 'Action is required ("retry" or "send_test").' });
      }

      if (body.action === 'sync_resend') {
        const result = await syncHistoricalResendData({ maxPages: 5, maxDetailFetches: 25 });
        if (!result.ok) {
          return res.status(400).json({ ok: false, error: result.reason || 'Resend sync skipped.' });
        }
        const msg = `Synced ${result.syncedMembers} member${result.syncedMembers === 1 ? '' : 's'}, ${result.syncedMessages} letter${result.syncedMessages === 1 ? '' : 's'}, and ${result.syncedEmails} email log${result.syncedEmails === 1 ? '' : 's'} from Resend${result.remainingToDetail ? ` (${result.remainingToDetail} more available — click Sync again)` : ''}.`;
        return res.status(200).json({ ok: true, message: msg, ...result });
      }

      if (body.action === 'send_test') {
        const recipient = String(body.recipient || '').trim();
        if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
          return res.status(400).json({ ok: false, error: 'Please enter a valid recipient email address.' });
        }
        const timestamp = new Date().toISOString();
        const subject = '[Admin Test] dwaynejohnsonofficial.com Email Pipeline Check';
        const html = buildTestEmailHtml({ recipient, triggeredBy: session.email, timestamp });
        const result = await dispatchEmail({ to: recipient, subject, html });

        const saved = await logEmail({
          recipient_email: recipient,
          email_type: 'test',
          subject,
          status: result.ok ? 'sent' : 'failed',
          error_message: result.error || '',
          provider: result.provider,
          provider_message_id: result.messageId || '',
          retry_payload: { to: recipient, subject, html, email_type: 'test' }
        });

        if (!result.ok) {
          return res.status(502).json({ ok: false, error: result.error || 'Test email delivery failed.', log: saved });
        }
        return res.status(200).json({ ok: true, message: `Test email sent to ${recipient} via ${result.provider}.`, log: saved });
      }

      if (body.action === 'retry') {
        const logRow = await getEmailLogById(body.id);
        if (!logRow) {
          return res.status(404).json({ ok: false, error: 'Email log record not found.' });
        }
        let payload = logRow.retry_payload;
        if (typeof payload === 'string') {
          try { payload = JSON.parse(payload); } catch { payload = null; }
        }
        if (!payload || !payload.to || !payload.html) {
          return res.status(400).json({
            ok: false,
            error: 'This log entry has no stored message payload to retry.'
          });
        }

        const result = await dispatchEmail({
          to: payload.to,
          cc: payload.cc,
          replyTo: payload.replyTo,
          subject: payload.subject || logRow.subject,
          html: payload.html
        });

        const saved = await logEmail({
          recipient_email: Array.isArray(payload.to) ? payload.to[0] : payload.to,
          email_type: `${payload.email_type || logRow.email_type}_retry`,
          subject: payload.subject || logRow.subject,
          status: result.ok ? 'sent' : 'failed',
          error_message: result.error || '',
          provider: result.provider,
          provider_message_id: result.messageId || '',
          retry_payload: payload
        });

        if (!result.ok) {
          return res.status(502).json({ ok: false, error: result.error || 'Retry failed.', log: saved });
        }
        return res.status(200).json({ ok: true, message: `Retried email delivered to ${logRow.recipient_email}.`, log: saved });
      }

      return res.status(400).json({ ok: false, error: 'Unsupported action.' });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Email logs operation failed.' });
  }
}
