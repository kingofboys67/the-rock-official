// /api/admin/members
// GET    -> Searchable, sortable, filterable, paginated Fan Club CRM (or ?format=csv export)
// PATCH  -> Update member status (active|vip|pending|spam) or private admin_notes
// POST   -> Trigger action (e.g. action: "resend_welcome")
// DELETE -> Delete member record (e.g. spam cleanup)

import { parseJsonBody, requireAdmin } from '../_lib/auth.js';
import { deleteMember, getMemberById, listMembers, logEmail, updateMember } from '../_lib/db.js';
import { buildApplicantCanvaEmailHtml, CLUB, dispatchEmail, getMailConfig } from '../_lib/mailer.js';

function csvCell(val) {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  const url = new URL(req.url, 'http://localhost');

  try {
    if (req.method === 'GET') {
      const search = url.searchParams.get('search') || '';
      const status = url.searchParams.get('status') || 'all';
      const country = url.searchParams.get('country') || 'all';
      const dateRange = url.searchParams.get('dateRange') || 'all';
      const sortBy = url.searchParams.get('sortBy') || 'created_at';
      const sortDir = url.searchParams.get('sortDir') || 'desc';
      const page = Number(url.searchParams.get('page') || 1);
      const limit = Number(url.searchParams.get('limit') || 15);
      const format = url.searchParams.get('format') || 'json';

      const result = await listMembers({
        search,
        status,
        country,
        dateRange,
        sortBy,
        sortDir,
        page,
        limit,
        all: format === 'csv'
      });

      if (format === 'csv') {
        const headers = ['Member ID', 'Full Name', 'Phone', 'Email', 'Age', 'Location', 'Detected Signup Location', 'Device', 'Referrer', 'Instagram', 'Favorite Film', 'Status', 'Admin Notes', 'Joined Date'];
        const lines = [
          headers.map(csvCell).join(','),
          ...result.members.map(m => {
            const loc = [m.signup_city, m.signup_region, m.signup_country || m.ip_country].filter(v => v && v !== 'Unknown').join(', ');
            return [
              m.member_code,
              m.full_name,
              m.phone,
              m.email,
              m.age != null ? m.age : '',
              m.selected_country || m.country,
              loc || 'Unknown',
              m.device_type || 'Desktop',
              m.referrer || 'Direct',
              m.instagram,
              m.favorite_movie,
              m.status,
              m.admin_notes,
              m.created_at
            ].map(csvCell).join(',');
          })
        ];
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="fan-club-members-${new Date().toISOString().slice(0, 10)}.csv"`);
        return res.status(200).send(lines.join('\r\n'));
      }

      return res.status(200).json({ ok: true, ...result });
    }

    if (req.method === 'PATCH') {
      const body = parseJsonBody(req);
      if (!body || !body.id) {
        return res.status(400).json({ ok: false, error: 'Member id is required.' });
      }
      const updated = await updateMember(body.id, {
        status: body.status,
        admin_notes: body.admin_notes
      });
      if (!updated) {
        return res.status(404).json({ ok: false, error: 'Member not found.' });
      }
      return res.status(200).json({ ok: true, member: updated });
    }

    if (req.method === 'POST') {
      const body = parseJsonBody(req);
      if (!body || body.action !== 'resend_welcome' || !body.id) {
        return res.status(400).json({ ok: false, error: 'Unsupported action or missing member id.' });
      }
      const member = await getMemberById(body.id);
      if (!member) {
        return res.status(404).json({ ok: false, error: 'Member not found.' });
      }
      const firstName = (member.full_name || 'Member').split(/\s+/)[0];
      const subject = `Welcome to ${CLUB} (#${member.member_code})`;
      const html = buildApplicantCanvaEmailHtml({
        applicationId: member.member_code,
        fullName: member.full_name,
        firstName,
        email: member.email,
        phone: member.phone,
        age: member.age,
        country: member.selected_country || member.country,
        favoriteEra: member.favorite_movie,
        submissionType: 'Fan Club Membership'
      });
      const mailCfg = getMailConfig();
      const result = await dispatchEmail({
        to: member.email,
        replyTo: mailCfg.inbox,
        subject,
        html
      });
      await logEmail({
        recipient_email: member.email,
        email_type: 'welcome_resend',
        subject,
        status: result.ok ? 'sent' : 'failed',
        error_message: result.error || '',
        provider: result.provider,
        provider_message_id: result.messageId || '',
        retry_payload: { to: member.email, replyTo: mailCfg.inbox, subject, html, email_type: 'welcome_resend' }
      });

      if (!result.ok) {
        return res.status(502).json({ ok: false, error: result.error || 'Failed to resend welcome email.' });
      }
      return res.status(200).json({ ok: true, message: `Welcome email resent to ${member.email}.` });
    }

    if (req.method === 'DELETE') {
      const id = url.searchParams.get('id') || parseJsonBody(req)?.id;
      if (!id) {
        return res.status(400).json({ ok: false, error: 'Member id is required.' });
      }
      const deleted = await deleteMember(id);
      if (!deleted) {
        return res.status(404).json({ ok: false, error: 'Member not found.' });
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Members operation failed.' });
  }
}
