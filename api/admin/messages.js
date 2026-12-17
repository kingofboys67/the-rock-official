// /api/admin/messages
// GET    -> List contact / letter inbox messages (or ?format=csv export)
// PATCH  -> Mark read or unread
// DELETE -> Delete a message

import { parseJsonBody, requireAdmin } from '../_lib/auth.js';
import { deleteMessage, listMessages, updateMessage } from '../_lib/db.js';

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
      const filter = url.searchParams.get('filter') || 'all';
      const search = url.searchParams.get('search') || '';
      const format = url.searchParams.get('format') || 'json';

      const result = await listMessages({ filter, search });

      if (format === 'csv') {
        const headers = ['ID', 'Name', 'Phone', 'Email', 'Country', 'Subject', 'Message', 'Read', 'Received At'];
        const lines = [
          headers.map(csvCell).join(','),
          ...result.messages.map(m => [
            m.application_id || m.id,
            m.name,
            m.phone || '',
            m.email,
            m.country,
            m.subject,
            m.message,
            m.read_status ? 'Read' : 'Unread',
            m.created_at
          ].map(csvCell).join(','))
        ];
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="site-messages-${new Date().toISOString().slice(0, 10)}.csv"`);
        return res.status(200).send(lines.join('\r\n'));
      }

      return res.status(200).json({ ok: true, ...result });
    }

    if (req.method === 'PATCH') {
      const body = parseJsonBody(req);
      if (!body || !body.id) {
        return res.status(400).json({ ok: false, error: 'Message id is required.' });
      }
      const updated = await updateMessage(body.id, { read_status: Boolean(body.read_status) });
      if (!updated) return res.status(404).json({ ok: false, error: 'Message not found.' });
      return res.status(200).json({ ok: true, message: updated });
    }

    if (req.method === 'DELETE') {
      const id = url.searchParams.get('id') || parseJsonBody(req)?.id;
      if (!id) return res.status(400).json({ ok: false, error: 'Message id is required.' });
      const deleted = await deleteMessage(id);
      if (!deleted) return res.status(404).json({ ok: false, error: 'Message not found.' });
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Messages operation failed.' });
  }
}
