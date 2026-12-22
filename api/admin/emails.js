// /api/admin/emails
// GET  -> Full log of automated emails (status filter, search, delivery rate summary)
// POST -> action: "retry" | "send_test" | "sync_resend" | "send_reply" | "broadcast" | "check_delivery"

import { parseJsonBody, requireAdmin } from '../_lib/auth.js';
import { getEmailLogById, listEmailLogs, listMembers, listMessages, logEmail, updateMessage } from '../_lib/db.js';
import {
  appendToHostingerSent,
  buildAdminReplyEmailHtml,
  buildAdminReplyEmailText,
  buildTestEmailHtml,
  CLUB,
  dispatchBatchEmails,
  dispatchEmail,
  getMailConfig,
  RESEND_ENDPOINT
} from '../_lib/mailer.js';
import { syncHistoricalResendData } from '../_lib/resend-sync.js';

const SYSTEM_EXCLUDE = new Set([
  'delivered@resend.dev',
  'contact@dwaynejohnsonofficial.com',
  'fanclub@dwaynejohnsonofficial.com',
  'unknown@dwaynejohnsonofficial.com'
]);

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

        // Fast broadcast delivery percentage report across recent Resend emails matching subject
        if (body.subjectMatch) {
          const needle = String(body.subjectMatch).trim().toLowerCase();
          const sinceMs = body.sinceIso ? new Date(body.sinceIso).getTime() : (Date.now() - 2 * 3600 * 1000);
          const matched = [];
          let cursor = '';
          for (let page = 0; page < 3; page++) {
            const qs = cursor ? `?limit=100&after=${encodeURIComponent(cursor)}` : '?limit=100';
            const resp = await fetch(`${RESEND_ENDPOINT}${qs}`, { headers: hdrs }).then(r => r.json()).catch(() => ({}));
            const batch = Array.isArray(resp?.data) ? resp.data : [];
            if (!batch.length) break;
            for (const item of batch) {
              const t = new Date(item.created_at || 0).getTime();
              if (t < sinceMs) continue;
              if (String(item.subject || '').toLowerCase().includes(needle)) {
                matched.push({
                  id: item.id,
                  to: Array.isArray(item.to) ? item.to[0] : item.to,
                  from: item.from,
                  last_event: String(item.last_event || 'sent').toLowerCase(),
                  created_at: item.created_at
                });
              }
            }
            if (!resp?.has_more && batch.length < 100) break;
            cursor = batch[batch.length - 1]?.id || '';
            if (!cursor) break;
          }
          const counts = {};
          const nonDelivered = [];
          for (const m of matched) {
            counts[m.last_event] = (counts[m.last_event] || 0) + 1;
            if (m.last_event !== 'delivered' && m.last_event !== 'opened' && m.last_event !== 'clicked') {
              nonDelivered.push({ to: m.to, status: m.last_event });
            }
          }
          const total = matched.length;
          const delivered = (counts.delivered || 0) + (counts.opened || 0) + (counts.clicked || 0);
          const deliveryPercent = total ? Math.round((delivered / total) * 1000) / 10 : 0;
          return res.status(200).json({
            ok: true,
            total,
            delivered,
            deliveryPercent,
            counts,
            nonDelivered: nonDelivered.slice(0, 30),
            sampleDelivered: matched.filter(m => m.last_event === 'delivered' || m.last_event === 'opened').slice(0, 8)
          });
        }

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
        const replySender = String(process.env.IMAP_USER || cfg.inbox || 'contact@dwaynejohnsonofficial.com').trim();
        const replyFromName = 'Dwayne Johnson Official';
        const html = buildAdminReplyEmailHtml({ recipientName, memberCode, subject, message });
        const text = buildAdminReplyEmailText({ recipientName, memberCode, message });
        const result = await dispatchEmail({
          to: recipient,
          fromEmail: replySender,
          fromName: replyFromName,
          replyTo: replySender,
          subject,
          html,
          text,
          entityRefId: `reply-${Date.now()}`
        });

        const saved = await logEmail({
          recipient_email: recipient,
          email_type: 'admin_reply',
          subject,
          status: result.ok ? 'sent' : 'failed',
          error_message: result.error || '',
          provider: result.provider,
          provider_message_id: result.messageId || '',
          retry_payload: {
            to: recipient,
            fromEmail: replySender,
            fromName: replyFromName,
            replyTo: replySender,
            subject,
            html,
            email_type: 'admin_reply'
          }
        });

        if (!result.ok) {
          return res.status(502).json({ ok: false, error: result.error || 'Reply email delivery failed.', log: saved });
        }

        // Save an exact copy into Hostinger's Sent Mail folder (INBOX.Sent) so it appears in Sent Mail everywhere
        const sentCopy = await appendToHostingerSent({
          fromHeader: `${replyFromName} <${replySender}>`,
          to: recipient,
          replyTo: replySender,
          subject,
          html,
          text
        });

        if (body.messageId) {
          await updateMessage(body.messageId, { read_status: true }).catch(() => {});
        }

        return res.status(200).json({
          ok: true,
          savedToSent: Boolean(sentCopy.ok),
          sentFolder: sentCopy.folder || 'INBOX.Sent',
          from: replySender,
          message: `Reply sent to ${recipient} from ${replySender}${sentCopy.ok ? ' & saved to Sent Mail' : ''}.`,
          log: saved
        });
      }

      if (body.action === 'broadcast') {
        const audience = String(body.audience || 'all').toLowerCase(); // 'members' | 'all'
        const subject = String(body.subject || '').trim().slice(0, 200);
        const message = String(body.message || '').trim().slice(0, 6000);
        if (!subject) {
          return res.status(400).json({ ok: false, error: 'Please enter a subject for your message.' });
        }
        if (!message) {
          return res.status(400).json({ ok: false, error: 'Please write a message to send.' });
        }

        const cfg = getMailConfig();
        const replySender = String(process.env.IMAP_USER || cfg.inbox || 'contact@dwaynejohnsonofficial.com').trim();
        const replyFromName = 'Dwayne Johnson Official';
        const timestamp = new Date().toISOString();

        const [membersRes, messagesRes] = await Promise.all([
          listMembers({ all: true }),
          audience === 'all' ? listMessages({ filter: 'all' }) : Promise.resolve({ messages: [] })
        ]);

        const recipientsMap = new Map();
        for (const m of (membersRes.members || [])) {
          if (m.status === 'spam') continue;
          const em = String(m.email || '').trim();
          const key = em.toLowerCase();
          if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em) || SYSTEM_EXCLUDE.has(key)) continue;
          if (!recipientsMap.has(key)) {
            recipientsMap.set(key, { email: em, name: m.full_name || 'Member', code: m.member_code || '' });
          }
        }
        if (audience === 'all') {
          for (const msg of (messagesRes.messages || [])) {
            const em = String(msg.email || '').trim();
            const key = em.toLowerCase();
            if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em) || SYSTEM_EXCLUDE.has(key)) continue;
            if (!recipientsMap.has(key)) {
              recipientsMap.set(key, { email: em, name: msg.name || 'Friend', code: msg.application_id || '' });
            }
          }
        }

        if (Array.isArray(body.extraRecipients)) {
          for (const extra of body.extraRecipients) {
            const em = String(extra?.email || extra || '').trim();
            const key = em.toLowerCase();
            if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) continue;
            if (!recipientsMap.has(key)) {
              recipientsMap.set(key, { email: em, name: extra?.name || 'Admin', code: extra?.code || '' });
            }
          }
        }

        const targets = [...recipientsMap.values()];
        if (!targets.length) {
          return res.status(400).json({ ok: false, error: 'No valid recipients found for this audience.' });
        }

        const batchItems = targets.map((t, idx) => ({
          to: t.email,
          fromEmail: replySender,
          fromName: replyFromName,
          replyTo: replySender,
          subject,
          html: buildAdminReplyEmailHtml({
            recipientName: t.name,
            memberCode: t.code,
            subject,
            message
          }),
          text: buildAdminReplyEmailText({
            recipientName: t.name,
            memberCode: t.code,
            message
          }),
          entityRefId: `broadcast-${Date.now()}-${idx}`
        }));

        const results = await dispatchBatchEmails(batchItems);
        const sentCount = results.filter(r => r.ok).length;
        const failedCount = results.length - sentCount;

        // Log deliveries into email_logs (in parallel batches of 20)
        for (let i = 0; i < results.length; i += 20) {
          await Promise.all(
            results.slice(i, i + 20).map(r =>
              logEmail({
                recipient_email: r.to,
                email_type: 'broadcast',
                subject,
                status: r.ok ? 'sent' : 'failed',
                error_message: r.error || '',
                provider: r.provider || 'resend',
                provider_message_id: r.id || ''
              }).catch(() => {})
            )
          );
        }

        // Append a summary record copy to Hostinger Sent Mail (INBOX.Sent)
        const summaryHtml = buildAdminReplyEmailHtml({
          recipientName: `All Signups (${sentCount} recipients)`,
          memberCode: '',
          subject,
          message: `[Broadcast sent to ${sentCount} unique signups (${audience === 'all' ? 'Fan Club Members + Fan Letters' : 'Fan Club Members Only'})]\n\n${message}`,
          timestamp
        });
        const sentCopy = await appendToHostingerSent({
          fromHeader: `${replyFromName} <${replySender}>`,
          to: `${sentCount} Fan Club Recipients <${replySender}>`,
          replyTo: replySender,
          subject: `[Broadcast · ${sentCount} fans] ${subject}`,
          html: summaryHtml
        });

        return res.status(200).json({
          ok: true,
          sentCount,
          failedCount,
          totalRecipients: targets.length,
          savedToSent: Boolean(sentCopy.ok),
          from: replySender,
          message: `Broadcast sent from ${replySender} to ${sentCount} of ${targets.length} signups${sentCopy.ok ? ' & saved to Sent Mail' : ''}.`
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
          fromEmail: payload.fromEmail,
          fromName: payload.fromName,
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
