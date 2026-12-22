// Shared Email Dispatcher (Resend primary + Hostinger implicit-TLS SMTP 465 fallback)
// Used by /api/fan-club, /api/admin/members (Resend Welcome), and /api/admin/emails (Retry / Send Test).

import tls from 'node:tls';

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';
export const CLUB = 'Dwayne Johnson Fan Club Official';
export const DEFAULT_INBOX_ADDRESS = 'contact@dwaynejohnsonofficial.com';
export const DEFAULT_FROM_ADDRESS = 'fanclub@dwaynejohnsonofficial.com';
export const DISCLAIMER = 'Dwayne Johnson Official Fan Club Inner Circle (dwaynejohnsonofficial.com).';

export const getSiteUrl = () =>
  (
    process.env.SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '') ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
  ).replace(/\/$/, '');

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getMailConfig() {
  const resendApiKey = process.env.RESEND_API_KEY || '';
  const smtpUser = process.env.HOSTINGER_SMTP_USER || process.env.IMAP_USER || '';
  const smtpPass = process.env.HOSTINGER_SMTP_PASS || process.env.IMAP_PASS || '';
  const smtpHost = process.env.HOSTINGER_SMTP_HOST || 'smtp.hostinger.com';
  const smtpPort = Number(process.env.HOSTINGER_SMTP_PORT || 465);
  const inbox = process.env.FANCLUB_INBOX || process.env.HOSTINGER_RECEIVER_EMAIL || smtpUser || DEFAULT_INBOX_ADDRESS;
  const rawFrom = process.env.RESEND_FROM_EMAIL || smtpUser || DEFAULT_FROM_ADDRESS;
  const fromAddr = (rawFrom.match(/<([^>]+)>/) || [, rawFrom])[1].trim();
  const fromHeader = fromAddr ? `${CLUB} <${fromAddr}>` : '';
  const configured = Boolean((resendApiKey || (smtpUser && smtpPass)) && inbox && fromHeader);
  const provider = resendApiKey ? 'resend' : (smtpUser && smtpPass ? 'hostinger-smtp' : 'unconfigured');
  return { resendApiKey, smtpUser, smtpPass, smtpHost, smtpPort, inbox, fromAddr, fromHeader, configured, provider };
}

export function htmlToPlainText(html = '') {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li)>/gi, '\n')
    .replace(/<td[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildAdminHostingerEmailHtml({
  applicationId,
  memberNumber,
  submissionType,
  fullName,
  email,
  phone,
  age,
  country,
  signupLocation,
  deviceType,
  instagram,
  favoriteEra,
  message,
  cardStyle,
  mayShare,
  timestamp
}) {
  const rows = [
    ['Member ID', `#${applicationId}${memberNumber ? ` (Card No. ${memberNumber})` : ''}`],
    ['Submission Type', submissionType],
    ['Full Name', fullName],
    ['Email Address', email],
    ['Phone Number (Compulsory)', phone || '—', true],
    ['Age', age != null && age !== '' ? `${age} years old` : '—'],
    ['Location (Where From)', country || '—'],
    ['Detected Signup Location', signupLocation || '—'],
    ['Device Type', deviceType || '—'],
    ['Instagram / Social Handle', instagram || '—'],
    ['Favorite Career Era / Film', favoriteEra || '—'],
    ['Card Style / Topic', cardStyle || '—'],
    ['Permission to Share', mayShare || '—'],
    ['Submitted At (UTC)', timestamp]
  ];

  const rowsHtml = rows
    .map(
      ([label, value, highlight]) => `
      <tr>
        <td style="padding:12px 16px;border-bottom:1px solid #2A2D24;font-family:'Helvetica Neue',Arial,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:${highlight ? '#D4FF00' : '#A7AC96'};width:36%;background-color:#191B15;">${escapeHtml(label)}</td>
        <td style="padding:12px 16px;border-bottom:1px solid #2A2D24;font-family:'Helvetica Neue',Arial,sans-serif;font-size:${highlight ? '17px' : '15px'};font-weight:${highlight ? '800' : '600'};color:${highlight ? '#D4FF00' : '#F7F7F2'};background-color:#1E2019;">${escapeHtml(value)}</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(submissionType)}: ${escapeHtml(fullName)}</title>
</head>
<body style="margin:0;padding:24px;background-color:#0F110C;font-family:'Helvetica Neue',Arial,sans-serif;color:#F7F7F2;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background-color:#141612;border:1px solid #2A2D24;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="height:6px;background-color:#D4FF00;font-size:0;line-height:0;">&nbsp;</td>
    </tr>
    <tr>
      <td style="padding:28px 32px 20px 32px;border-bottom:1px solid #2A2D24;">
        <div style="font-size:11px;font-weight:800;letter-spacing:0.18em;text-transform:uppercase;color:#D4FF00;margin-bottom:8px;">
          THE ROCK FAN CLUB · NEW SUBMISSION
        </div>
        <h1 style="margin:0;font-size:24px;font-weight:900;letter-spacing:-0.02em;color:#F7F7F2;text-transform:uppercase;">
          ${escapeHtml(submissionType)}
        </h1>
        <p style="margin:6px 0 0 0;font-size:13px;color:#A7AC96;">
          Member ID: <strong style="color:#D4FF00;">#${escapeHtml(applicationId)}</strong> · Reply directly to this email to contact <strong style="color:#F7F7F2;">${escapeHtml(fullName)}</strong>.
        </p>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 32px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #2A2D24;border-radius:8px;overflow:hidden;">
          ${rowsHtml}
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:0 32px 28px 32px;">
        <div style="padding:18px 20px;background-color:#191B15;border-left:4px solid #D4FF00;border-radius:6px;">
          <div style="font-size:11px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;color:#D4FF00;margin-bottom:8px;">
            NOTE / LETTER
          </div>
          <div style="font-size:15px;line-height:1.6;color:#F7F7F2;white-space:pre-wrap;">${escapeHtml(message || 'No personal note provided.')}</div>
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:18px 32px;background-color:#0F110C;border-top:1px solid #2A2D24;font-size:12px;color:#858A76;text-align:center;">
        Delivered to Hostinger Email inbox · ${escapeHtml(getSiteUrl() || 'dwaynejohnsonofficial.com')}
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildApplicantCanvaEmailHtml({ applicationId, fullName, firstName, email, phone, age, country, favoriteEra, submissionType }) {
  const isLetter = /letter/i.test(submissionType || '');
  const url = getSiteUrl() || 'https://dwaynejohnsonofficial.com';
  const lead = isLetter
    ? 'Thanks for writing to the fan club. Your letter arrived, and if you asked a question we’ll reply to this email address.'
    : 'You’re in. Welcome to the Official Fan Club Inner Circle. We’ll send you exclusive dispatches and updates, and you can manage your membership any time.';
  const profileLine = [
    `#${applicationId}`,
    country ? country : '',
    age != null && age !== '' ? `Age ${age}` : '',
    phone ? phone : '',
    favoriteEra ? `Favourite: ${favoriteEra}` : ''
  ].filter(Boolean).join(' · ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${CLUB} — ${isLetter ? 'letter received' : 'welcome'}</title>
</head>
<body style="margin:0;padding:0;background-color:#F7F7F2;font-family:'Helvetica Neue',Arial,sans-serif;color:#141612;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F7F7F2;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#141612;border-radius:20px;overflow:hidden;border:1px solid #2A2D24;">
        <tr><td style="height:8px;background-color:#D4FF00;font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td style="padding:32px 32px 8px 32px;">
          <span style="display:inline-block;padding:6px 12px;background-color:#D4FF00;color:#141612;font-size:10px;font-weight:900;letter-spacing:0.16em;text-transform:uppercase;border-radius:999px;">THE ROCK · FAN CLUB OFFICIAL</span>
          <h1 style="margin:22px 0 12px 0;font-size:30px;line-height:1;font-weight:900;letter-spacing:-0.02em;text-transform:uppercase;color:#F7F7F2;">
            ${isLetter ? 'Thanks' : 'Welcome'}, <span style="color:#D4FF00;">${escapeHtml(firstName)}</span>.
          </h1>
          <p style="margin:0;font-size:15px;line-height:1.6;color:#C8CCBA;">${lead}</p>
        </td></tr>
        ${isLetter ? '' : `
        <tr><td style="padding:20px 32px 8px 32px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#1E2019;border:2px solid #D4FF00;border-radius:14px;">
            <tr><td style="padding:18px 20px;">
              <div style="font-size:10px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;color:#8E947E;">OFFICIAL MEMBER PASS</div>
              <div style="margin-top:4px;font-size:20px;font-weight:900;text-transform:uppercase;color:#F7F7F2;">${escapeHtml(fullName)}</div>
              ${email ? `<div style="margin-top:6px;font-size:12px;color:#A7AC96;">${escapeHtml(email)}</div>` : ''}
              <div style="margin-top:10px;font-size:13px;color:#C8CCBA;">${escapeHtml(profileLine)}</div>
            </td></tr>
          </table>
        </td></tr>`}
        <tr><td align="center" style="padding:24px 32px 8px 32px;">
          <a href="${url}" style="display:inline-block;padding:13px 26px;background-color:#D4FF00;color:#141612;font-size:13px;font-weight:900;letter-spacing:0.1em;text-transform:uppercase;text-decoration:none;border-radius:999px;">Back to the fan club →</a>
        </td></tr>
        <tr><td style="padding:24px 32px;font-size:12px;line-height:1.6;color:#8E947E;border-top:1px solid #262920;">
          ${DISCLAIMER} You got this email because this address was entered on the fan club website. If that wasn’t you, ignore this email or reply and we’ll delete it.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function buildAdminReplyEmailHtml({ recipientName, memberCode, subject, message, timestamp }) {
  const firstName = String(recipientName || 'Friend').trim().split(/\s+/)[0] || 'Friend';
  const url = getSiteUrl() || 'https://dwaynejohnsonofficial.com';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(subject || CLUB)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F7F7F2;font-family:'Helvetica Neue',Arial,sans-serif;color:#141612;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F7F7F2;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#141612;border-radius:20px;overflow:hidden;border:1px solid #2A2D24;">
        <tr><td style="height:8px;background-color:#D4FF00;font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td style="padding:30px 32px 14px 32px;">
          <span style="display:inline-block;padding:6px 12px;background-color:#D4FF00;color:#141612;font-size:10px;font-weight:900;letter-spacing:0.16em;text-transform:uppercase;border-radius:999px;">THE ROCK · FAN CLUB OFFICIAL</span>
          <h1 style="margin:20px 0 6px 0;font-size:26px;line-height:1.15;font-weight:900;letter-spacing:-0.02em;color:#F7F7F2;">
            Hi <span style="color:#D4FF00;">${escapeHtml(firstName)}</span>,
          </h1>
          ${memberCode ? `<div style="font-size:12px;color:#8E947E;letter-spacing:0.06em;">Member Reference: <strong style="color:#D4FF00;">#${escapeHtml(memberCode)}</strong></div>` : ''}
        </td></tr>
        <tr><td style="padding:10px 32px 24px 32px;">
          <div style="padding:20px 22px;background-color:#1B1E17;border:1px solid #2A2D24;border-left:4px solid #D4FF00;border-radius:12px;font-size:15px;line-height:1.68;color:#F7F7F2;white-space:pre-wrap;">${escapeHtml(message)}</div>
        </td></tr>
        <tr><td style="padding:0 32px 24px 32px;font-size:13px;color:#C8CCBA;">
          You can reply directly to this email if you need anything else.
          <div style="margin-top:16px;">
            <a href="${url}" style="display:inline-block;padding:11px 22px;background-color:#D4FF00;color:#141612;font-size:12px;font-weight:900;letter-spacing:0.1em;text-transform:uppercase;text-decoration:none;border-radius:999px;">Visit dwaynejohnsonofficial.com →</a>
          </div>
        </td></tr>
        <tr><td style="padding:18px 32px;font-size:12px;line-height:1.5;color:#8E947E;border-top:1px solid #262920;">
          ${DISCLAIMER}${timestamp ? ` · Sent ${escapeHtml(timestamp)}` : ''}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function buildTestEmailHtml({ recipient, triggeredBy, timestamp }) {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Admin Test Email — dwaynejohnsonofficial.com</title></head>
<body style="margin:0;padding:24px;background-color:#0F110C;font-family:'Helvetica Neue',Arial,sans-serif;color:#F7F7F2;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background-color:#141612;border:1px solid #2A2D24;border-radius:16px;overflow:hidden;">
    <tr><td style="height:6px;background-color:#D4FF00;"></td></tr>
    <tr><td style="padding:28px 32px;">
      <div style="font-size:11px;font-weight:800;letter-spacing:0.18em;text-transform:uppercase;color:#D4FF00;margin-bottom:10px;">ADMIN COMMAND CENTER · DELIVERY TEST</div>
      <h1 style="margin:0 0 12px 0;font-size:24px;font-weight:900;color:#F7F7F2;">Email Pipeline Verified ✓</h1>
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#C8CCBA;">This test email confirms your Resend / Hostinger Email configuration on <strong>dwaynejohnsonofficial.com</strong> is active and delivering properly.</p>
      <div style="padding:14px 16px;background:#191B15;border:1px solid #2A2D24;border-radius:10px;font-size:13px;color:#A7AC96;">
        <div><strong>Recipient:</strong> ${escapeHtml(recipient)}</div>
        <div style="margin-top:4px;"><strong>Triggered By:</strong> ${escapeHtml(triggeredBy || 'Admin')}</div>
        <div style="margin-top:4px;"><strong>Timestamp (UTC):</strong> ${escapeHtml(timestamp)}</div>
      </div>
    </td></tr>
  </table>
</body>
</html>`;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function sendResendEmail(apiKey, payload, attempt = 0) {
  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      await sleep(700 * (attempt + 1));
      return sendResendEmail(apiKey, payload, attempt + 1);
    }
    return {
      ok: response.ok,
      status: response.status,
      provider: 'resend',
      messageId: data?.id || '',
      error: response.ok ? '' : (data?.message || `Resend returned HTTP ${response.status}`),
      data
    };
  } catch (err) {
    if (attempt < 2) {
      await sleep(700 * (attempt + 1));
      return sendResendEmail(apiKey, payload, attempt + 1);
    }
    return {
      ok: false,
      status: 502,
      provider: 'resend',
      messageId: '',
      error: err?.message || 'Resend network error',
      data: {}
    };
  }
}

function sendHostingerSmtpEmail({ host, port, user, pass }, { fromHeaderStr, fromAddr, toAddr, replyTo, subject, html }) {
  return new Promise(resolve => {
    const socket = tls.connect({ host, port, servername: host, timeout: 12000 });
    let buf = '';
    let step = 0;
    const finish = (ok, status, message) => {
      try { socket.end(); } catch {}
      resolve({
        ok,
        status,
        provider: 'hostinger-smtp',
        messageId: '',
        error: ok ? '' : message,
        data: { message }
      });
    };
    socket.on('timeout', () => finish(false, 504, 'Hostinger SMTP connection timed out.'));
    socket.on('error', err => finish(false, 502, err.message || 'Hostinger SMTP socket error.'));

    const sendLine = line => socket.write(line + '\r\n');
    const b64Subject = `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
    const b64Html = Buffer.from(html, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');

    socket.on('data', chunk => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\r\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!/^\d{3} /.test(line)) continue;
        const code = Number(line.slice(0, 3));
        if (code >= 400) return finish(false, code, line);
        if (step === 0 && code === 220) { step = 1; sendLine('EHLO dwaynejohnsonofficial.com'); }
        else if (step === 1 && code === 250) { step = 2; sendLine('AUTH LOGIN'); }
        else if (step === 2 && code === 334) { step = 3; sendLine(Buffer.from(user, 'utf8').toString('base64')); }
        else if (step === 3 && code === 334) { step = 4; sendLine(Buffer.from(pass, 'utf8').toString('base64')); }
        else if (step === 4 && code === 235) { step = 5; sendLine(`MAIL FROM:<${fromAddr}>`); }
        else if (step === 5 && code === 250) { step = 6; sendLine(`RCPT TO:<${toAddr}>`); }
        else if (step === 6 && code === 250) { step = 7; sendLine('DATA'); }
        else if (step === 7 && code === 354) {
          step = 8;
          const rawMsg = [
            `From: ${fromHeaderStr}`,
            `To: <${toAddr}>`,
            replyTo ? `Reply-To: <${replyTo}>` : null,
            `Subject: ${b64Subject}`,
            `Date: ${new Date().toUTCString()}`,
            'MIME-Version: 1.0',
            'Content-Type: text/html; charset=UTF-8',
            'Content-Transfer-Encoding: base64',
            '',
            b64Html,
            '.'
          ].filter(v => v !== null).join('\r\n');
          sendLine(rawMsg);
        } else if (step === 8 && code === 250) {
          step = 9;
          sendLine('QUIT');
          return finish(true, 200, 'Delivered via Hostinger SMTP');
        }
      }
    });
  });
}

export async function dispatchEmail({ to, cc, replyTo, fromEmail, fromName, subject, html, text, entityRefId }) {
  const cfg = getMailConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      provider: 'unconfigured',
      messageId: '',
      error: 'Email service not configured (set RESEND_API_KEY or HOSTINGER_SMTP_USER/PASS).',
      data: {}
    };
  }
  const toList = Array.isArray(to) ? to : [to];
  const plainText = text || htmlToPlainText(html);
  const effectiveFromAddr = String(fromEmail || cfg.fromAddr).trim();
  const effectiveFromHeader = `${fromName || CLUB} <${effectiveFromAddr}>`;

  if (cfg.resendApiKey) {
    const resendRes = await sendResendEmail(cfg.resendApiKey, {
      from: effectiveFromHeader,
      to: toList,
      ...(cc && cc.length ? { cc } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
      subject,
      html,
      text: plainText,
      headers: {
        'X-Entity-Ref-ID': entityRefId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      }
    });
    if (resendRes.ok || !(cfg.smtpUser && cfg.smtpPass)) {
      return resendRes;
    }
    // Automatic fallback to Hostinger SMTP if Resend failed
    const smtpFallback = await sendHostingerSmtpEmail(
      { host: cfg.smtpHost, port: cfg.smtpPort, user: cfg.smtpUser, pass: cfg.smtpPass },
      {
        fromHeaderStr: `${fromName || CLUB} <${cfg.smtpUser}>`,
        fromAddr: cfg.smtpUser,
        toAddr: toList[0],
        replyTo,
        subject,
        html
      }
    );
    return smtpFallback.ok ? smtpFallback : resendRes;
  }

  return sendHostingerSmtpEmail(
    { host: cfg.smtpHost, port: cfg.smtpPort, user: cfg.smtpUser, pass: cfg.smtpPass },
    {
      fromHeaderStr: `${fromName || CLUB} <${cfg.smtpUser}>`,
      fromAddr: cfg.smtpUser,
      toAddr: toList[0],
      replyTo,
      subject,
      html
    }
  );
}

export async function dispatchBatchEmails(items) {
  const cfg = getMailConfig();
  if (!cfg.resendApiKey) {
    // Fallback to sequential single dispatch if only SMTP is configured
    const results = [];
    for (const item of items) {
      const r = await dispatchEmail(item);
      results.push({ to: Array.isArray(item.to) ? item.to[0] : item.to, ok: r.ok, id: r.messageId, error: r.error, provider: r.provider });
    }
    return results;
  }

  const results = [];
  const chunkSize = 100;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const payloads = chunk.map(item => {
      const toList = Array.isArray(item.to) ? item.to : [item.to];
      const effectiveFromAddr = String(item.fromEmail || cfg.fromAddr).trim();
      const effectiveFromHeader = `${item.fromName || CLUB} <${effectiveFromAddr}>`;
      return {
        from: effectiveFromHeader,
        to: toList,
        ...(item.replyTo ? { reply_to: item.replyTo } : {}),
        subject: item.subject,
        html: item.html,
        text: item.text || htmlToPlainText(item.html),
        headers: {
          'X-Entity-Ref-ID': item.entityRefId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        }
      };
    });

    let ok = false;
    let data = {};
    let errMsg = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(`${RESEND_ENDPOINT}/batch`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.resendApiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(payloads)
        });
        data = await res.json().catch(() => ({}));
        if (res.ok) {
          ok = true;
          break;
        }
        errMsg = data?.message || `Resend batch HTTP ${res.status}`;
        if ((res.status === 429 || res.status >= 500) && attempt < 2) {
          await sleep(700 * (attempt + 1));
          continue;
        }
        break;
      } catch (err) {
        errMsg = err?.message || 'Resend batch network error';
        if (attempt < 2) await sleep(700 * (attempt + 1));
      }
    }

    const ids = Array.isArray(data?.data) ? data.data : [];
    chunk.forEach((item, idx) => {
      const toAddr = Array.isArray(item.to) ? item.to[0] : item.to;
      results.push({
        to: toAddr,
        ok,
        id: ids[idx]?.id || '',
        error: ok ? '' : errMsg,
        provider: 'resend'
      });
    });
    if (i + chunkSize < items.length) await sleep(500);
  }
  return results;
}

function buildRawMimeMessage({ fromHeader, to, replyTo, subject, html, text }) {
  const boundary = `----=_Part_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const b64Subj = `=?UTF-8?B?${Buffer.from(String(subject || ''), 'utf8').toString('base64')}?=`;
  const plainText = text || htmlToPlainText(html);
  const b64Text = Buffer.from(plainText, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  const b64Html = Buffer.from(String(html || ''), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  const toHeader = Array.isArray(to) ? to.join(', ') : String(to || '');
  const msgId = `<${Date.now()}.${Math.random().toString(36).slice(2, 10)}@dwaynejohnsonofficial.com>`;

  return [
    `From: ${fromHeader}`,
    `To: ${toHeader}`,
    replyTo ? `Reply-To: ${replyTo}` : null,
    `Subject: ${b64Subj}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${msgId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Text,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Html,
    '',
    `--${boundary}--`,
    ''
  ].filter(line => line !== null).join('\r\n');
}

export async function appendToHostingerSent({ fromHeader, to, replyTo, subject, html, text }) {
  const host = String(process.env.IMAP_HOST || 'imap.hostinger.com').trim();
  const port = Number(process.env.IMAP_PORT || 993);
  const user = String(process.env.IMAP_USER || process.env.HOSTINGER_SMTP_USER || '').trim();
  const pass = String(process.env.IMAP_PASS || process.env.HOSTINGER_SMTP_PASS || '').trim();
  if (!host || !port || !user || !pass) {
    return { ok: false, skipped: true, error: 'Hostinger IMAP not configured' };
  }

  let client = null;
  try {
    const { ImapFlow } = await import('imapflow');
    client = new ImapFlow({
      host,
      port,
      secure: port === 993,
      auth: { user, pass },
      logger: false,
      connectionTimeout: 8000,
      greetingTimeout: 6000,
      socketTimeout: 10000
    });
    await client.connect();
    const boxes = await client.list().catch(() => []);
    const sentBox = boxes.find(b => b.specialUse === '\\Sent') ||
      boxes.find(b => /(^|\.)sent$/i.test(b.path) || /^sent/i.test(b.name));
    const folderPath = sentBox?.path || 'INBOX.Sent';

    const rawMime = buildRawMimeMessage({ fromHeader, to, replyTo, subject, html, text });
    await client.append(folderPath, rawMime, ['\\Seen'], new Date());
    return { ok: true, folder: folderPath };
  } catch (err) {
    console.warn('[mailer] appendToHostingerSent warning:', err?.message || err);
    return { ok: false, error: err?.message || 'Could not save to Sent Mail' };
  } finally {
    if (client) {
      try { await client.logout(); } catch {}
    }
  }
}
