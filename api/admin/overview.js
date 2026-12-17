// GET /api/admin/overview?range=24h|7d|30d|90d
// Returns Overview KPIs, Traffic Trend Chart series, Live Activity Feed,
// Analytics & Engagement Breakdown, and System Health status.

import { requireAdmin } from '../_lib/auth.js';
import { getOverviewAndAnalytics, pingDatabase } from '../_lib/db.js';
import { getMailConfig, getSiteUrl } from '../_lib/mailer.js';
import { syncHistoricalResendData } from '../_lib/resend-sync.js';

let autoSyncedResend = false;

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed. Use GET.' });
  }
  const session = requireAdmin(req, res);
  if (!session) return;

  try {
    const url = new URL(req.url, 'http://localhost');
    const range = url.searchParams.get('range') || '7d';

    let [dbHealth, overview] = await Promise.all([
      pingDatabase(),
      getOverviewAndAnalytics(range)
    ]);

    // Auto-backfill historical Fan Club signups & emails from Resend once on an empty database
    const mailCfg = getMailConfig();
    if (
      dbHealth.ok &&
      !autoSyncedResend &&
      mailCfg.resendApiKey &&
      overview?.kpis?.totalMembers === 0 &&
      overview?.kpis?.emailsSent === 0 &&
      overview?.kpis?.emailsFailed === 0
    ) {
      autoSyncedResend = true;
      try {
        const syncRes = await syncHistoricalResendData({ maxPages: 2, maxDetailFetches: 15 });
        if (syncRes?.ok && (syncRes.syncedMembers > 0 || syncRes.syncedEmails > 0 || syncRes.syncedMessages > 0)) {
          overview = await getOverviewAndAnalytics(range);
        }
      } catch (err) {
        console.warn('[overview] auto resend sync warning:', err?.message || err);
      }
    }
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
