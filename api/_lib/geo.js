// Production geolocation, device detection, and referrer parsing helper
// Automatically reads Vercel / Cloudflare edge geolocation headers with a fast public-IP fallback.

function safeDecode(v) {
  if (!v) return '';
  try { return decodeURIComponent(String(v)).trim(); } catch { return String(v).trim(); }
}

export function getClientIp(req) {
  const xff = req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || '';
  const raw = Array.isArray(xff) ? xff[0] : String(xff || req.socket?.remoteAddress || '');
  return raw.split(',')[0].trim().replace(/^::ffff:/, '');
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip === '::1' || ip === 'localhost') return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (/^(fc|fd|fe80)/i.test(ip)) return true;
  return false;
}

export function detectDeviceType(ua = '', hintMobile = '') {
  const u = String(ua || '').toLowerCase();
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(u)) return 'Tablet';
  if (hintMobile === '?1' || /mobile|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(u)) return 'Mobile';
  return 'Desktop';
}

export function parseReferrerDomain(ref = '', host = '') {
  if (!ref) return 'Direct';
  try {
    const u = new URL(ref);
    const h = u.hostname.replace(/^www\./, '').toLowerCase();
    const selfHost = String(host || '').split(':')[0].replace(/^www\./, '').toLowerCase();
    if (!h || h === selfHost || h === 'dwaynejohnsonofficial.com') return 'Direct';
    if (h.includes('google.')) return 'Google';
    if (h.includes('bing.')) return 'Bing';
    if (h.includes('instagram.')) return 'Instagram';
    if (h === 't.co' || h.includes('twitter.') || h === 'x.com') return 'X / Twitter';
    if (h.includes('facebook.') || h.includes('fb.')) return 'Facebook';
    if (h.includes('youtube.') || h === 'youtu.be') return 'YouTube';
    if (h.includes('tiktok.')) return 'TikTok';
    if (h.includes('chatgpt.') || h.includes('openai.')) return 'ChatGPT';
    if (h.includes('perplexity.')) return 'Perplexity';
    return h;
  } catch {
    return 'Direct';
  }
}

export function formatLocationLabel({ city, region, country }) {
  const parts = [city, region, country].map(v => String(v || '').trim()).filter(v => v && v !== 'Unknown');
  return parts.length ? parts.join(', ') : 'Unknown';
}

async function lookupIpFallback(ip) {
  if (isPrivateIp(ip)) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1200);
  try {
    const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || data.success === false) return null;
    return {
      city: String(data.city || '').slice(0, 100),
      region: String(data.region || data.region_code || '').slice(0, 100),
      country: String(data.country_code || data.country || '').slice(0, 80)
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveRequestGeo(req, { allowIpFallback = true } = {}) {
  const h = req.headers || {};
  let country = safeDecode(h['x-vercel-ip-country'] || h['cf-ipcountry'] || '');
  let region = safeDecode(h['x-vercel-ip-country-region'] || '');
  let city = safeDecode(h['x-vercel-ip-city'] || '');

  if ((!country || !city) && allowIpFallback) {
    const ip = getClientIp(req);
    const fb = await lookupIpFallback(ip);
    if (fb) {
      if (!city && fb.city) city = fb.city;
      if (!region && fb.region) region = fb.region;
      if (!country && fb.country) country = fb.country;
    }
  }

  return {
    city: city.slice(0, 100),
    region: region.slice(0, 100),
    country: (country || 'Unknown').slice(0, 80),
    device_type: detectDeviceType(h['user-agent'] || '', h['sec-ch-ua-mobile'] || ''),
    referrer: parseReferrerDomain(h.referer || h.referrer || '', h.host || '')
  };
}
