// /api/admin/emails
// GET  -> Full log of automated emails (status filter, search, delivery rate summary)
// POST -> action: "retry" | "send_test" | "sync_resend" | "send_reply"

import { parseJsonBody, requireAdmin } from '../_lib/auth.js';
import { getEmailLogById, listEmailLogs, logEmail, updateMessage } from '../_lib/db.js';
import { buildAdminReplyEmailHtml, buildTestEmailHtml, CLUB, dispatchEmail, getMailConfig, RESEND_ENDPOINT } from '../_lib/mailer.js';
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

      if (body.action === 'check_delivery') {
        const cfg = getMailConfig();
        if (!cfg.resendApiKey) {
          return res.status(400).json({ ok: false, error: 'RESEND_API_KEY is not configured.' });
        }
        const hdrs = { Authorization: `Bearer ${cfg.resendApiKey}` };
        const [domResp, recentLogs] = await Promise.all([
          fetch('https://api.resend.com/domains', { headers: hdrs }).then(r => r.json()).catch(() => ({})),
          listEmailLogs({ limit: Math.min(12, Math.max(1, Number(body.limit || 8))) })
        ]);
        const domains = (domResp.data || [])
          .filter(d => String(d.name || '').toLowerCase().includes('dwayne'))
          .map(d => ({ name: d.name, status: d.status, region: d.region }));

        const deliveries = [];
        const idsToCheck = Array.isArray(body.ids) && body.ids.length
          ? body.ids.slice(0, 8)
          : (recentLogs.emails || []).map(e => e.provider_message_id).filter(Boolean).slice(0, 6);

        for (const id of idsToCheck) {
          const r = await fetch(`${RESEND_ENDPOINT}/${encodeURIComponent(id)}`, { headers: hdrs })
            .then(x => x.json())
            .catch(err => ({ error: err?.message }));
          deliveries.push({
            id,
            to: r.to,
            from: r.from,
            subject: r.subject,
            last_event: r.last_event || r.message || r.error || 'unknown',
            created_at: r.created_at
          });
          await new Promise(resolve => setTimeout(resolve, 200));
        }

        return res.status(200).json({ ok: true, domains, deliveries });
      }

      if (body.action === 'sync_resend') {
        const result = await syncHistoricalResendData({ maxPages: 10, maxDetailFetches: 25 });
        if (!result.ok) {
          return res.status(400).json({ ok: false, error: result.reason || 'Resend sync skipped.' });
        }
        const msg = `Synced ${result.syncedMembers} member${result.syncedMembers === 1 ? '' : 's'}, ${result.syncedMessages} letter${result.syncedMessages === 1 ? '' : 's'}, and ${result.syncedEmails} email log${result.syncedEmails === 1 ? '' : 's'} from Resend${result.remainingToDetail ? ` (${result.remainingToDetail} more available — click Sync again)` : ''}.`;
        return res.status(200).json({ ok: true, message: msg, ...result });
      }

      if (body.action === 'send_reply') {
        const recipient = String(body.to || '').trim();
        if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(recipient)) {
          return res.status(400).json({ ok: false, error: 'A valid recipient email address is required.' });
        }
        const subject = String(body.subject || `Re: ${CLUB}`).trim().slice(0, 200);
        const message = String(body.message || '').trim().slice(0, 6000);
        if (!message) {
          return res.status(400).json({ ok: false, error: 'Please write a reply message before sending.' });
        }
        const recipientName = String(body.recipientName || '').trim().slice(0, 120);
        const memberCode = String(body.memberCode || '').trim().slice(0, 40);
        const timestamp = new Date().toISOString();
        const cfg = getMailConfig();
        const html = buildAdminReplyEmailHtml({ recipientName, memberCode, subject, message, timestamp });
        const result = await dispatchEmail({
          to: recipient,
          replyTo: cfg.inbox,
          subject,
          html
        });

        const saved = await logEmail({
          recipient_email: recipient,
          email_type: 'admin_reply',
          subject,
          status: result.ok ? 'sent' : 'failed',
          error_message: result.error || '',
          provider: result.provider,
          provider_message_id: result.messageId || '',
          retry_payload: { to: recipient, replyTo: cfg.inbox, subject, html, email_type: 'admin_reply' }
        });

        if (!result.ok) {
          return res.status(502).json({ ok: false, error: result.error || 'Reply email delivery failed.', log: saved });
        }

        if (body.messageId) {
          await updateMessage(body.messageId, { read_status: true }).catch(() => {});
        }

        return res.status(200).json({
          ok: true,
          message: `Reply sent to ${recipient} via ${result.provider}.`,
          log: saved
        });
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
