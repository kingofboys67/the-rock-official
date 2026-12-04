// Lightweight first-party site tracker for dwaynejohnsonofficial.com
// Loaded with `defer` — zero layout shift (CLS: 0.00), zero render-blocking, uses navigator.sendBeacon.
(() => {
  if (typeof window === 'undefined' || location.pathname.startsWith('/admin')) return;

  const SESSION_KEY = 'dj_site_sid';
  let sessionId = '';
  try {
    sessionId = sessionStorage.getItem(SESSION_KEY) || '';
    if (!sessionId) {
      sessionId = (crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
      sessionStorage.setItem(SESSION_KEY, sessionId);
    }
  } catch {
    sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function cleanPath() {
    let p = location.pathname || '/';
    if (p === '/index.html') p = '/';
    return p;
  }

  function send(eventType, label = '') {
    try {
      const payload = JSON.stringify({
        event_type: eventType,
        page_path: cleanPath(),
        label: String(label || '').trim().slice(0, 200),
        referrer: document.referrer || '',
        session_id: sessionId
      });
      if (navigator.sendBeacon) {
        const blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon('/api/track', blob)) return;
      }
      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true
      }).catch(() => {});
    } catch {}
  }

  // 1. Automatic Page View
  send('page_view', document.title || cleanPath());

  // Track Fan Club open if landing directly on /fanclub.html or #fan-club
  let fanClubTracked = false;
  function trackFanClubOnce(label) {
    if (fanClubTracked) return;
    fanClubTracked = true;
    send('fan_club_open', label || cleanPath());
  }
  if (/fanclub/i.test(cleanPath()) || location.hash === '#fan-club' || location.hash === '#join') {
    trackFanClubOnce('Direct Fan Club Visit');
  }

  // 2. Delegated click tracking (trailers, card downloads, Fan Club opens, primary CTAs)
  document.addEventListener('click', e => {
    const target = e.target?.closest?.('a, button');
    if (!target) return;

    // Card download buttons
    if (target.id === 'homePassDownload' || target.id === 'joinDownload' || target.id === 'joinPassDownload') {
      send('card_download', target.id === 'homePassDownload' ? 'Home VIP Pass PNG' : 'Fan Club Studio Pass PNG');
      return;
    }

    // Movie catalog trailer modal buttons ([data-play])
    if (target.matches('[data-play]')) {
      const card = target.closest('.catalog-rank, .catalog-card, .movie-detail, article, li');
      const heading = card?.querySelector('h1, h2, h3, .catalog-title')?.textContent?.trim();
      const movieLabel = heading || target.dataset.play || 'Movie Trailer';
      send('trailer_play', movieLabel);
      return;
    }

    // Homepage trailer switcher / audio play / YouTube watch buttons
    if (target.matches('.movies-switch-pill')) {
      send('trailer_play', target.textContent.trim());
      return;
    }
    if (target.matches('.movies-audio-btn, .movies-ext-watch')) {
      const card = target.closest('.movies-trailer-card');
      const title = card?.querySelector('.movies-meta-title')?.textContent?.trim() || 'Featured Trailer';
      send('trailer_play', title);
      return;
    }

    // Fan club CTAs
    const href = target.getAttribute('href') || '';
    if (href.includes('fanclub') || href.includes('#fan-club') || href.includes('#join')) {
      trackFanClubOnce(target.textContent.trim() || 'Fan Club CTA');
      send('cta_click', target.textContent.trim() || 'Fan Club');
      return;
    }

    // Movie spotlight / film detail links
    if (target.matches('.movies-poster-card, .catalog-open')) {
      const title = target.querySelector('.movies-poster-title')?.textContent?.trim() || target.textContent.trim() || 'Film Spotlight';
      send('cta_click', `Film: ${title}`);
      return;
    }

    // Primary pill CTAs or external venture links
    if (target.matches('.pill') || (target.tagName === 'A' && target.target === '_blank')) {
      const text = target.textContent.trim().replace(/\s+/g, ' ');
      if (text) send('cta_click', text);
    }
  }, { passive: true });

  // Track Fan Club form focus as fan_club_open
  document.addEventListener('focusin', e => {
    if (e.target?.closest?.('#homeFanClubForm, #joinForm')) {
      trackFanClubOnce('Fan Club Form Focus');
    }
  }, { passive: true });

  // 3. Non-blocking live site settings sync (zero CLS: floating fixed banner only if enabled)
  const applySettings = () => {
    fetch('/api/site-settings', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(cfg => {
        if (!cfg || !cfg.ok) return;

        // Optional floating announcement banner (renders NOTHING when disabled)
        if (cfg.announcement_banner_enabled && cfg.announcement_banner_text) {
          if (sessionStorage.getItem('dj_banner_dismissed') === cfg.announcement_banner_text) return;
          const bar = document.createElement('div');
          bar.id = 'djLiveAnnouncement';
          bar.setAttribute('role', 'status');
          bar.style.cssText = [
            'position:fixed', 'left:50%', 'bottom:18px', 'transform:translateX(-50%)',
            'z-index:9990', 'max-width:min(92vw,680px)', 'display:flex', 'align-items:center',
            'gap:14px', 'padding:11px 18px', 'border-radius:999px',
            'background:#141612', 'color:#F7F7F2', 'border:1px solid rgba(212,255,0,.55)',
            'box-shadow:0 16px 40px rgba(0,0,0,.45)', 'font:600 13px/1.35 "Mona Sans",system-ui,sans-serif'
          ].join(';');
          const dot = document.createElement('span');
          dot.style.cssText = 'width:8px;height:8px;border-radius:50%;background:#D4FF00;flex:0 0 auto;';
          const txt = document.createElement('span');
          txt.textContent = cfg.announcement_banner_text;
          const close = document.createElement('button');
          close.type = 'button';
          close.setAttribute('aria-label', 'Dismiss announcement');
          close.textContent = '✕';
          close.style.cssText = 'border:0;background:transparent;color:#A7AC96;cursor:pointer;font-size:14px;padding:2px 4px;margin-left:auto;';
          close.onclick = () => {
            try { sessionStorage.setItem('dj_banner_dismissed', cfg.announcement_banner_text); } catch {}
            bar.remove();
          };
          bar.append(dot, txt, close);
          document.body.appendChild(bar);
        }

        // Optional Fan Club sign-ups closed state
        if (cfg.fanclub_signups_open === false) {
          ['#homeFanClubForm', '#joinForm'].forEach(sel => {
            const form = document.querySelector(sel);
            if (!form) return;
            const btn = form.querySelector('button[type="submit"]');
            if (btn) {
              btn.disabled = true;
              btn.textContent = 'Sign-ups Temporarily Paused';
            }
            const err = form.querySelector('#homeFanClubError, #joinError');
            if (err) err.textContent = 'Fan Club sign-ups are temporarily paused. Check back soon.';
          });
        }
      })
      .catch(() => {});
  };

  if ('requestIdleCallback' in window) {
    requestIdleCallback(applySettings, { timeout: 2500 });
  } else {
    setTimeout(applySettings, 800);
  }
})();
