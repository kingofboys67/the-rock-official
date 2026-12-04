// GET /api/admin/overview?range=24h|7d|30d|90d
// Returns Overview KPIs, Traffic Trend Chart series, Live Activity Feed,
// Analytics & Engagement Breakdown, and System Health status.

import { requireAdmin } from '../_lib/auth.js';
import { getOverviewAndAnalytics, pingDatabase } from '../_lib/db.js';
import { getMailConfig, getSiteUrl } from '../_lib/mailer.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed. Use GET.' });
  }
  const session = requireAdmin(req, res);
  if (!session) return;

  try {
    const url = new URL(req.url, 'http://localhost');
    const range = url.searchParams.get('range') || '7d';

    const [dbHealth, overview] = await Promise.all([
      pingDatabase(),
      getOverviewAndAnalytics(range)
    ]);

    const mailCfg = getMailConfig();
    const health = {
      database: dbHealth,
      email: {
        ok: mailCfg.configured,
        provider: mailCfg.provider,
        inbox: mailCfg.inbox,
        sender: mailCfg.fromAddr,
        label: mailCfg.configured
          ? (mailCfg.provider === 'resend' ? 'Resend API Ready' : 'Hostinger SMTP Ready')
          : 'Email Service Unconfigured'
      },
      api: {
        ok: true,
        siteUrl: getSiteUrl() || 'dwaynejohnsonofficial.com',
        endpoints: ['/api/fan-club', '/api/track', '/api/site-settings', '/api/admin/*']
      }
    };

    return res.status(200).json({
      ok: true,
      generatedAt: new Date().toISOString(),
      ...overview,
      health
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Failed to load dashboard overview.'
    });
  }
}
