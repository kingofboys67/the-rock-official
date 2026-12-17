// contact.html + fanclub.html: background lines, menu, and the letter form.
(() => {
  const $ = s => document.querySelector(s);

  // ---- topographic contour lines (same generator as the other pages)
  function topo(w, h, seed) {
    let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const blobs = 2 + Math.floor(rnd() * 2), out = [];
    for (let b = 0; b < blobs; b++) {
      const cx = rnd() * w, cy = rnd() * h, p1 = rnd() * 6, p2 = rnd() * 6, p3 = rnd() * 6;
      for (let r = 1; r <= 16; r++) {
        const R = r * Math.min(w, h) * 0.055; let d = '';
        for (let a = 0; a <= 64; a++) {
          const t = a / 64 * Math.PI * 2;
          const k = R * (1 + .22 * Math.sin(3 * t + p1) + .12 * Math.sin(5 * t + p2) + .06 * Math.sin(8 * t + p3 + r * .15));
          d += (a ? 'L' : 'M') + (cx + Math.cos(t) * k * 1.5).toFixed(1) + ' ' + (cy + Math.sin(t) * k).toFixed(1);
        }
        out.push(`<path d="${d}Z"/>`);
      }
    }
    return `<svg class="topo" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${out.join('')}</svg>`;
  }
  document.querySelectorAll('.contours').forEach((s, i) => s.insertAdjacentHTML('afterbegin', topo(1440, 900, 7919 + i * 977)));

  // ---- menu
  const menu = $('#menu'), mb = $('#menuBtn');
  const setMenu = o => { menu.hidden = !o; mb.setAttribute('aria-expanded', o); document.body.style.overflow = o ? 'hidden' : ''; };
  mb.onclick = () => setMenu(menu.hidden);
  menu.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setMenu(false)));
  addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) setMenu(false); });

  // ---- social links (contact.html), from site-config.js
  const socials = $('#socials');
  if (socials && window.SITE_CONFIG) {
    SITE_CONFIG.socials.filter(x => x.url).forEach(x => {
      const a = document.createElement('a');
      a.className = 'contact-social'; a.href = x.url; a.target = '_blank'; a.rel = 'noopener';
      a.innerHTML = `<span class="contact-social-name"></span><span class="contact-social-handle"></span><span class="contact-social-arrow" aria-hidden="true">↗</span>`;
      a.children[0].textContent = x.name; a.children[1].textContent = x.handle;
      socials.append(a);
    });
  }

  // ---- letter form (contact.html)
  const form = $('#letter');
  if (!form) return;
  // Letters go to the inbox set in site-config.js (SITE_CONFIG.formEndpoint).

  $('#letterDate').textContent = new Date().toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });
  const salutes = { fan: 'Dear Rock,', club: 'Dear Fan Club,', site: 'Hello,', other: 'Hello,' };
  form.topic.onchange = () => { $('#salute').textContent = salutes[form.topic.value]; };
  const msg = form.message, count = $('#letterCount');
  const grow = () => { msg.style.height = 'auto'; msg.style.height = msg.scrollHeight + 'px'; count.textContent = `${msg.value.length} / 4000`; };
  msg.addEventListener('input', grow);

  const FAKE_SUBSCRIBERS = new Set([
    '0000000', '00000000', '000000000', '0000000000',
    '1111111', '11111111', '1111111111',
    '1234567', '12345678', '123456789', '1234567890',
    '0123456', '01234567', '012345678', '0123456789',
    '9876543', '98765432', '987654321', '9876543210',
    '5555555', '5555555555', '9999999', '9999999999'
  ]);

  function normalizeAndValidatePhone(rawPhone, dialCode) {
    const raw = String(rawPhone || '').trim();
    if (!raw || !/^[+]?[\d\s\-().]+$/.test(raw)) return { ok: false, e164: '' };
    let e164 = '';
    let subscriberDigits = '';
    if (raw.startsWith('+')) {
      const digits = raw.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) return { ok: false, e164: '' };
      e164 = `+${digits}`;
      subscriberDigits = digits;
    } else {
      const codeDigits = String(dialCode || '').replace(/\D/g, '');
      let localDigits = raw.replace(/\D/g, '');
      if (codeDigits && codeDigits !== '1' && localDigits.startsWith('0') && localDigits.length >= 8) {
        localDigits = localDigits.slice(1);
      }
      if (localDigits.length < 7) return { ok: false, e164: '' };
      const fullDigits = codeDigits ? `${codeDigits}${localDigits}` : localDigits;
      if (fullDigits.length < 7 || fullDigits.length > 15) return { ok: false, e164: '' };
      e164 = `+${fullDigits}`;
      subscriberDigits = localDigits;
    }
    if (/^(\d)\1+$/.test(subscriberDigits) || FAKE_SUBSCRIBERS.has(subscriberDigits)) {
      return { ok: false, e164: '' };
    }
    return { ok: true, e164 };
  }

  const err = $('#letterError');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    err.textContent = '';
    const bad = [...form.querySelectorAll('[required]')].find(f => !f.value.trim() || !f.checkValidity());
    if (bad) {
      if (bad.name === 'email') err.textContent = 'That email address doesn’t look right.';
      else if (bad.name === 'phone') err.textContent = 'A valid phone number is required to send your message.';
      else if (bad.name === 'from') err.textContent = 'Please enter where you are writing from (City & Country).';
      else if (bad.name === 'message') err.textContent = 'Your letter is empty.';
      else err.textContent = 'Please sign with your full name.';
      bad.focus(); return;
    }
    const phoneCheck = normalizeAndValidatePhone(form.phone?.value, form.dialCode?.value);
    if (!phoneCheck.ok) {
      err.textContent = 'A valid phone number is required to send your message (at least 7 real digits).';
      form.phone?.focus(); return;
    }
    const data = Object.fromEntries(new FormData(form)); data.share = form.share.checked;
    const send = form.querySelector('.contact-send'); send.disabled = true; send.textContent = 'Sending…';
    try {
      const to = form.topic.options[form.topic.selectedIndex].text;
      const res = await sendToInbox(`Letter: ${to} (from ${data.name.trim()})`, {
        submissionType: `Fan letter · ${to}`,
        fullName: data.name.trim(),
        email: data.email.trim(),
        phone: phoneCheck.e164,
        country: data.from?.trim() || 'Global',
        favoriteEra: to,
        message: data.message.trim(),
        mayShare: data.share ? 'yes' : 'no',
        website: form.website?.value || ''
      });
      const first = data.name.trim().split(/\s+/)[0];
      $('#sentName').textContent = res?.applicationId ? `${first} (#${res.applicationId})` : first;
      $('#letterBody').hidden = true; $('#letterSent').hidden = false; $('#letterSent').focus();
    } catch (ex) {
      err.textContent = ex?.message || 'Your letter didn’t go through. Please try again in a moment.';
    } finally { send.disabled = false; send.textContent = 'Seal & send →'; }
  });
  $('#letterAgain').onclick = () => { form.reset(); grow(); $('#salute').textContent = salutes.fan; $('#letterSent').hidden = true; $('#letterBody').hidden = false; msg.focus(); };
})();
