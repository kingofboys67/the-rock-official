// Home page fan club sign-up (#fan-club):
// Strictly enforces all 5 mandatory registration fields (Full Name, Email, International Phone Number,
// Age 13–120, and Location) with real-time inline validation, updates the 3D membership card live,
// posts to /api/fan-club, and transitions into the on-screen membership pass with PNG download.
(async () => {
  const canvas = document.getElementById('fanclubHomeCard');
  if (!canvas || !window.RockCard) return;

  const KEY = 'rockFanClubMember';
  let member = null;
  try { member = JSON.parse(localStorage.getItem(KEY)); } catch {}

  const since = new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }).toUpperCase();
  const draftNumber = member?.number || (1000 + Math.floor(Math.random() * 9000));
  const PW = 392, PH = 472;
  let photo = null, photoData = member?.photo || '';

  const loadImg = src => new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = no;
    i.src = src;
  });

  async function cropFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImg(url);
      const c = document.createElement('canvas');
      c.width = PW; c.height = PH;
      const s = Math.max(PW / img.naturalWidth, PH / img.naturalHeight);
      const w = img.naturalWidth * s, h = img.naturalHeight * s;
      c.getContext('2d').drawImage(img, (PW - w) / 2, (PH - h) * .3, w, h);
      return c.toDataURL('image/jpeg', .85);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const thumbEl = document.getElementById('homePhotoThumb');
  const pickTextEl = document.getElementById('homePhotoPickText');
  const removeBtn = document.getElementById('homePhotoRemove');
  const photoInput = document.getElementById('homePhotoInput');

  async function setPhoto(src) {
    photoData = src || '';
    photo = src ? await loadImg(src).catch(() => null) : null;
    if (thumbEl) { thumbEl.hidden = !photo; if (photo) thumbEl.src = src; }
    if (removeBtn) removeBtn.hidden = !photo;
    if (pickTextEl) pickTextEl.textContent = photo ? 'Change photo' : 'Add photo';
  }

  if (photoData) await setPhoto(photoData);

  const form = document.getElementById('homeFanClubForm');
  const errEl = document.getElementById('homeFanClubError');
  const submitBtn = document.getElementById('homeFanClubSubmit');
  const passBox = document.getElementById('homeCanvaPass');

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

  function getSelectedStyle() {
    const checked = form?.querySelector('input[name="cardStyle"]:checked');
    return checked?.value || member?.style || 'volt';
  }

  function getFormDraft() {
    if (!form) return member || { number: draftNumber, since, name: '', phone: '', age: '', city: '', movie: '', style: 'volt' };
    const locVal = form.location?.value.trim() || member?.city || '';
    return {
      number: member?.number || draftNumber,
      since: member?.since || since,
      name: form.fullName.value.trim() || member?.name || '',
      email: form.email.value.trim() || member?.email || '',
      phone: form.phone?.value.trim() || member?.phone || '',
      age: form.age?.value.trim() || member?.age || '',
      city: locVal,
      instagram: form.instagram.value.trim() || member?.instagram || '',
      movie: form.favoriteEra.value || member?.movie || 'Attitude Era / The Final Boss',
      message: form.message.value.trim() || member?.message || '',
      style: getSelectedStyle(),
      photo: photoData
    };
  }

  function renderCard() {
    const d = getFormDraft();
    RockCard.draw(canvas, d, photo);
  }

  function showCanvaPass(data, appId) {
    if (!passBox || !form) return;
    const first = (data.name || 'Member').split(/\s+/)[0];
    document.getElementById('homePassId').textContent = `#${appId}`;
    document.getElementById('homePassFirst').textContent = first.toUpperCase();
    document.getElementById('homePassEmail').textContent = data.email;
    document.getElementById('homePassName').textContent = data.name;
    document.getElementById('homePassLocation').textContent = data.city || 'Global';
    document.getElementById('homePassEra').textContent = data.movie || 'Attitude Era / The Final Boss';
    form.hidden = true;
    passBox.hidden = false;
  }

  if (form && member?.name) {
    form.fullName.value = member.name || '';
    form.email.value = member.email || '';
    if (form.phone && member.phone) form.phone.value = member.phone;
    if (form.age && member.age) form.age.value = member.age;
    if (form.location) form.location.value = member.city || '';
    form.instagram.value = member.instagram || '';
    if (member.movie) form.favoriteEra.value = member.movie;
    form.message.value = member.message || '';
    if (member.style) {
      const radio = form.querySelector(`input[name="cardStyle"][value="${member.style}"]`);
      if (radio) radio.checked = true;
    }
  }

  if (photoInput) {
    photoInput.addEventListener('change', async e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      errEl.textContent = '';
      try {
        await setPhoto(await cropFile(file));
        renderCard();
      } catch {
        errEl.textContent = 'That photo couldn’t be opened. Try a JPG or PNG.';
      }
    });
  }
  if (removeBtn) {
    removeBtn.addEventListener('click', async () => {
      await setPhoto('');
      renderCard();
    });
  }

  await RockCard.fonts();
  renderCard();

  if (!form) return;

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
    if (fieldName === 'fullName') {
      const v = form.fullName.value.trim();
      const msg = v.length < 2 ? 'Please enter your Full Name (at least 2 characters).' : '';
      setFieldError('fullName', msg);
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

  const REQUIRED_FIELDS = ['fullName', 'email', 'phone', 'age', 'location'];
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

  form.addEventListener('input', renderCard);
  form.addEventListener('change', renderCard);

  form.addEventListener('submit', async e => {
    e.preventDefault();
    errEl.textContent = '';

    let firstInvalid = null;
    for (const fieldName of REQUIRED_FIELDS) {
      const valid = validateField(fieldName);
      if (!valid && !firstInvalid) firstInvalid = form.elements[fieldName];
    }
    if (firstInvalid) {
      errEl.textContent = firstInvalid.name === 'phone'
        ? 'A valid phone number is required to complete Fan Club registration'
        : 'Please complete all 5 required fields highlighted above to finish Fan Club registration.';
      firstInvalid.focus();
      return;
    }

    const fullName = form.fullName.value.trim();
    const email = form.email.value.trim();
    const phoneCheck = normalizeAndValidatePhone(form.phone.value, form.dialCode?.value);
    const phone = phoneCheck.e164;
    const age = Number(form.age.value.trim());
    const location = form.location.value.trim();
    const instagram = form.instagram.value.trim();
    const favoriteEra = form.favoriteEra.value;
    const message = form.message.value.trim();
    const style = getSelectedStyle();
    const website = form.website?.value || '';

    const origText = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Submitting Application…';

    const nextMember = {
      ...getFormDraft(),
      name: fullName,
      email,
      phone,
      age,
      city: location,
      instagram,
      movie: favoriteEra,
      message,
      style,
      photo: photoData
    };

    try {
      const res = await window.sendToInbox(
        `[New fan club member] ${fullName} — ${location}`,
        {
          submissionType: 'Fan Club Membership',
          memberNumber: String(nextMember.number).padStart(6, '0'),
          name: fullName,
          fullName,
          email,
          phone,
          age,
          location,
          country: location,
          instagram,
          favoriteEra,
          message,
          cardStyle: style,
          hasPhoto: photoData ? 'yes' : 'no',
          website
        }
      );
      const appId = res?.applicationId || `RFC-2026-${String(nextMember.number).slice(-4).padStart(4, '0')}`;
      nextMember.applicationId = appId;
      member = nextMember;
      try { localStorage.setItem(KEY, JSON.stringify(member)); }
      catch { try { localStorage.setItem(KEY, JSON.stringify({ ...member, photo: '' })); } catch {} }
      renderCard();
      showCanvaPass(member, appId);
    } catch (err) {
      errEl.textContent = err?.message || 'We couldn’t sign you up just now. Please try again.';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = origText;
    }
  });

  const dlBtn = document.getElementById('homePassDownload');
  if (dlBtn) {
    dlBtn.addEventListener('click', () => {
      canvas.toBlob(b => {
        if (!b) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        const idSlug = (member?.applicationId || 'RFC-2026').toLowerCase();
        a.download = `the-rock-fan-club-${idSlug}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }, 'image/png');
    });
  }

  const resetBtn = document.getElementById('homePassReset');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      passBox.hidden = true;
      form.hidden = false;
      form.fullName.focus();
    });
  }
})();
