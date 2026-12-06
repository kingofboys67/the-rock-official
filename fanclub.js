// fanclub.html: Dedicated Fan Club registration studio + downloadable VIP membership card.
// Strictly enforces all 5 mandatory registration fields (Full Name, Email, International Phone Number,
// Age 13–120, and Location) with real-time inline validation before posting to /api/fan-club.
(async () => {
  const $ = s => document.querySelector(s);
  const form = $('#joinForm'), canvas = $('#card'), err = $('#joinError');
  const passBox = $('#joinCanvaPass');
  const KEY = 'rockFanClubMember';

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

  // ---- saved member (if any)
  let member = null;
  try { member = JSON.parse(localStorage.getItem(KEY)); } catch {}
  const store = m => {
    try { localStorage.setItem(KEY, JSON.stringify(m)); return true; }
    catch { try { localStorage.setItem(KEY, JSON.stringify({ ...m, photo: '' })); } catch {} return false; }
  };

  // ---- card photo: cropped once to the card's portrait frame (2x), kept as a small JPEG
  let photo = null, photoData = '';
  const PW = 392, PH = 472;
  const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  async function setPhoto(src) {
    photoData = src || '';
    photo = src ? await loadImg(src) : null;
    $('#photoThumb').hidden = !src; if (src) $('#photoThumb').src = src;
    $('#photoRemove').hidden = !src;
    $('#photoPickText').textContent = src ? 'Change photo' : 'Add a photo';
  }
  async function cropFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImg(url);
      const c = document.createElement('canvas'); c.width = PW; c.height = PH;
      const s = Math.max(PW / img.naturalWidth, PH / img.naturalHeight);
      const w = img.naturalWidth * s, h = img.naturalHeight * s;
      c.getContext('2d').drawImage(img, (PW - w) / 2, (PH - h) * .3, w, h);
      return c.toDataURL('image/jpeg', .85);
    } finally { URL.revokeObjectURL(url); }
  }

  // ---- append complete filmography options after the 6 featured Career Eras
  try {
    const films = await (await fetch('media/movies.json')).json();
    const dup = t => films.filter(f => f.title === t).length > 1;
    films.slice().sort((a, b) => b.year - a.year || a.title.localeCompare(b.title)).forEach(f => {
      const val = dup(f.title) ? `${f.title} (${f.year})` : f.title;
      if (![...form.movie.options].some(o => o.value === val)) {
        form.movie.add(new Option(`${f.title} (${f.year})`, val));
      }
    });
  } catch {}

  // ---- form state
  const since = () => new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }).toUpperCase();
  const draft = { number: member?.number || 1000 + Math.floor(Math.random() * 8999), since: member?.since || since() };
  const read = () => ({
    ...draft,
    name: form.name.value.trim(),
    phone: form.phone?.value.trim() || '',
    age: form.age?.value.trim() || '',
    city: form.location?.value.trim() || '',
    instagram: form.instagram?.value.trim() || '',
    movie: form.movie.value,
    message: form.message?.value.trim() || '',
    style: form.style.value,
    photo: photoData
  });
  const heroCard = $('#heroCard');
  const render = () => {
    const d = read();
    RockCard.draw(canvas, d, photo);
    if (heroCard) RockCard.draw(heroCard, member || (d.name ? d : { ...d, style: 'volt' }), member ? photo : (d.name ? photo : null));
  };

  function showCanvaPass(m, appId) {
    if (!passBox) return;
    const first = (m.name || 'Member').split(/\s+/)[0];
    $('#joinPassId').textContent = `#${appId}`;
    $('#joinPassFirst').textContent = first.toUpperCase();
    $('#joinPassEmail').textContent = m.email;
    $('#joinPassName').textContent = m.name;
    $('#joinPassLocation').textContent = m.city || 'Global';
    $('#joinPassEra').textContent = m.movie || 'Attitude Era / The Final Boss';
    form.hidden = true;
    passBox.hidden = false;
  }

  const joined = m => {
    $('#joinSubmit').textContent = 'Update my card →';
    $('#joinDownload').hidden = false;
    $('#joinLede').textContent = `Welcome to the fan club, ${m.name.split(/\s+/)[0]}. Member ID #${m.applicationId || ('RFC-2026-' + String(m.number).slice(-4).padStart(4, '0'))}. Download your card and keep it.`;
    $('#cardCaption').textContent = 'Your membership card';
  };

  if (member) {
    form.name.value = member.name || '';
    if (form.phone && member.phone) form.phone.value = member.phone;
    if (form.age && member.age) form.age.value = member.age;
    if (form.location) form.location.value = member.city || '';
    form.email.value = member.email || '';
    if (form.instagram) form.instagram.value = member.instagram || '';
    if (member.movie) form.movie.value = member.movie;
    if (form.message) form.message.value = member.message || '';
    form.style.value = member.style || 'field';
    if (member.photo) await setPhoto(member.photo).catch(() => setPhoto(''));
    joined(member);
  }

  $('#photoInput').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    err.textContent = '';
    try { await setPhoto(await cropFile(file)); render(); }
    catch { err.textContent = 'That photo couldn’t be opened. Try a JPG or PNG.'; }
  });
  $('#photoRemove').onclick = async () => { await setPhoto(''); render(); };

  function setFieldError(fieldName, message) {
    const input = form.elements[fieldName];
    const errNode = form.querySelector(`[data-err-for="${fieldName}"]`);
    if (errNode) errNode.textContent = message || '';
    if (input && input.classList) {
      input.classList.toggle('is-invalid', Boolean(message));
      input.setAttribute('aria-invalid', message ? 'true' : 'false');
    }
  }

  function validateField(fieldName) {
    if (fieldName === 'name') {
      const v = form.name.value.trim();
      const msg = v.length < 2 ? 'Please enter your Full Name (at least 2 characters).' : '';
      setFieldError('name', msg);
      return !msg;
    }
    if (fieldName === 'email') {
      const v = form.email.value.trim();
      const msg = (!v || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) ? 'Please enter a valid Email Address.' : '';
      setFieldError('email', msg);
      return !msg;
    }
    if (fieldName === 'phone') {
      const res = normalizeAndValidatePhone(form.phone.value, form.dialCode?.value);
      const msg = res.ok ? '' : 'A valid phone number is required to complete Fan Club registration';
      setFieldError('phone', msg);
      return res.ok;
    }
    if (fieldName === 'age') {
      const raw = String(form.age.value || '').trim();
      const n = Number(raw);
      const ok = raw !== '' && Number.isInteger(n) && n >= 13 && n <= 120;
      const msg = ok ? '' : 'Please enter a valid Age (13 to 120).';
      setFieldError('age', msg);
      return ok;
    }
    if (fieldName === 'location') {
      const v = form.location.value.trim();
      const msg = v.length < 2 ? 'Please enter your Location (City & Country).' : '';
      setFieldError('location', msg);
      return !msg;
    }
    return true;
  }

  const REQUIRED_FIELDS = ['name', 'email', 'phone', 'age', 'location'];
  REQUIRED_FIELDS.forEach(name => {
    const el = form.elements[name];
    if (!el) return;
    el.addEventListener('blur', () => validateField(name));
    el.addEventListener('input', () => {
      if (el.classList.contains('is-invalid')) validateField(name);
    });
  });
  if (form.dialCode) {
    form.dialCode.addEventListener('change', () => {
      if (form.phone?.value.trim()) validateField('phone');
    });
  }

  await RockCard.fonts();
  render();
  form.addEventListener('input', render);
  form.addEventListener('change', render);

  form.addEventListener('submit', async e => {
    e.preventDefault();
    err.textContent = '';

    let firstInvalid = null;
    for (const fieldName of REQUIRED_FIELDS) {
      const valid = validateField(fieldName);
      if (!valid && !firstInvalid) firstInvalid = form.elements[fieldName];
    }
    if (firstInvalid) {
      err.textContent = firstInvalid.name === 'phone'
        ? 'A valid phone number is required to complete Fan Club registration'
        : 'Please complete all 5 required fields highlighted above to finish Fan Club registration.';
      firstInvalid.focus();
      return;
    }

    const phoneCheck = normalizeAndValidatePhone(form.phone.value, form.dialCode?.value);
    const ageNum = Number(form.age.value.trim());
    const location = form.location.value.trim();
    const next = { ...read(), email: form.email.value.trim(), phone: phoneCheck.e164, age: ageNum, city: location };
    const btn = $('#joinSubmit'), label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Submitting Application…';
    let appId = `RFC-2026-${String(next.number).slice(-4).padStart(4, '0')}`;
    try {
      const res = await sendToInbox(`[New fan club member] ${next.name} — ${location}`, {
        submissionType: member ? 'Fan Club Membership Update' : 'Fan Club Membership',
        memberNumber: String(next.number).padStart(6, '0'),
        name: next.name,
        fullName: next.name,
        email: next.email,
        phone: next.phone,
        age: ageNum,
        location,
        country: location,
        instagram: next.instagram,
        favoriteEra: next.movie,
        message: next.message,
        cardStyle: next.style,
        memberSince: next.since,
        hasPhoto: next.photo ? 'yes' : 'no',
        website: form.website?.value || ''
      });
      if (res?.applicationId) appId = res.applicationId;
    } catch (ex) {
      err.textContent = ex?.message || 'We couldn’t register you just now. Please try again in a moment.';
      btn.disabled = false; btn.textContent = label; return;
    }
    btn.disabled = false;
    next.applicationId = appId;
    member = next; render(); joined(member);
    if (!store(member)) err.textContent = 'You’re registered, but this browser had no room to keep the photo. Download your card to keep it.';
    showCanvaPass(member, appId);
  });

  const downloadCardPng = () => canvas.toBlob(b => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    const slug = (member?.applicationId || `RFC-2026-${String(read().number).slice(-4).padStart(4, '0')}`).toLowerCase();
    a.download = `the-rock-fan-club-${slug}.png`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, 'image/png');

  $('#joinDownload').onclick = downloadCardPng;
  if ($('#joinPassDownload')) $('#joinPassDownload').onclick = downloadCardPng;
  if ($('#joinPassReset')) {
    $('#joinPassReset').onclick = () => {
      passBox.hidden = true;
      form.hidden = false;
      form.name.focus();
    };
  }
})();
