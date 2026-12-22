// Executive Admin Command Center Frontend (/admin)
// Zero hardcoded secrets — authenticates strictly against 7-day HttpOnly signed session cookies via /api/admin/*.
(() => {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const VIEW_TITLES = {
    overview: 'Overview & Live Pulse',
    members: 'Fan Club Members CRM',
    mails: 'Mails & Inbox',
    analytics: 'Site Analytics & Engagement'
  };

  const state = {
    admin: null,
    activeView: 'overview',
    activeMailTab: 'hostinger',
    range: '7d',
    autoRefresh: true,
    countdown: 30,
    timerId: null,
    overviewData: null,
    membersQuery: {
      search: '',
      status: 'all',
      country: 'all',
      dateRange: 'all',
      sortBy: 'created_at',
      sortDir: 'desc',
      page: 1,
      limit: 15
    },
    membersData: null,
    activeMember: null,
    emailFilter: { status: 'all', search: '' },
    inboxFilter: 'all',
    inboxSearch: '',
    messagesList: [],
    activeInquiry: null,
    activeImapEmail: null,
    imapQuery: { filter: 'real', search: '', page: 1, limit: 30 },
    imapData: null,
    imapLoaded: false,
    trendChart: null,
    deviceChart: null
  };

  // ---------- Utilities ----------
  let toastTimer = null;
  function toast(msg, isError = false) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.toggle('error', isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3800);
  }

  function formatTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d)) return '—';
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function timeAgo(iso) {
    if (!iso) return '';
    const diff = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diff < 60) return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  function formatMemberLocation(m) {
    const geo = [m.signup_city, m.signup_region, m.signup_country || m.ip_country]
      .map(v => String(v || '').trim())
      .filter(v => v && v !== 'Unknown');
    return geo.length ? geo.join(', ') : '';
  }

  function phoneHref(phone) {
    const clean = String(phone || '').replace(/[^\d+]/g, '');
    return clean ? `tel:${clean}` : '';
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {})
      },
      ...opts
    });
    const data = await res.json().catch(() => ({ ok: false, error: `Server error (${res.status})` }));
    if (res.status === 401 && !path.includes('/login')) {
      showLogin();
      throw new Error('Session expired. Please sign in again.');
    }
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  // ---------- Auth & Shell Switching ----------
  function showLogin() {
    stopAutoRefresh();
    state.admin = null;
    $('#dashboardShell').hidden = true;
    $('#mobileNav').hidden = true;
    $('#loginView').hidden = false;
    $('#loginEmail').focus();
  }

  function showDashboard(admin) {
    state.admin = admin;
    $('#adminEmailLabel').textContent = admin.email;
    $('#loginView').hidden = true;
    $('#dashboardShell').hidden = false;
    $('#mobileNav').hidden = false;
    updateMobileControls();
    startAutoRefresh();
    loadSettings().catch(() => {});
    refreshActiveView();
  }

  function updateMobileControls() {
    const isMob = window.innerWidth <= 820;
    $('#mobileLogoutBtn').style.display = isMob ? 'inline-flex' : 'none';
  }
  window.addEventListener('resize', updateMobileControls);

  function switchView(view) {
    if (!VIEW_TITLES[view]) return;
    state.activeView = view;
    $('#viewHeading').textContent = VIEW_TITLES[view];
    $$('.view').forEach(s => { s.hidden = s.id !== `view-${view}`; });
    $$('.nav-item, #mobileNav button').forEach(b => {
      b.classList.toggle('active', b.dataset.view === view);
    });
    refreshActiveView();
  }

  function switchMailTab(tab) {
    state.activeMailTab = tab;
    $$('#mailSubtabs .subtab-btn').forEach(b => b.classList.toggle('active', b.dataset.mailtab === tab));
    $$('.mailpanel').forEach(p => { p.hidden = p.id !== `mailpanel-${tab}`; });
    if (tab === 'hostinger') loadImapInbox();
    else if (tab === 'inquiries') loadMessages();
    else if (tab === 'outgoing') loadEmails();
  }

  async function refreshActiveView() {
    if (!state.admin) return;
    try {
      if (state.activeView === 'overview' || state.activeView === 'analytics') {
        await loadOverview();
      } else if (state.activeView === 'members') {
        await loadMembers();
      } else if (state.activeView === 'mails') {
        if (state.activeMailTab === 'hostinger') await Promise.all([loadImapInbox(), loadMessages()]);
        else if (state.activeMailTab === 'inquiries') await loadMessages();
        else if (state.activeMailTab === 'outgoing') await loadEmails();
      }
    } catch (err) {
      toast(err.message || 'Refresh failed', true);
    }
  }

  // ---------- Auto-Refresh (30s) ----------
  function startAutoRefresh() {
    stopAutoRefresh();
    state.countdown = 30;
    $('#refreshCountdown').textContent = state.autoRefresh ? `Live · ${state.countdown}s` : 'Paused';
    state.timerId = setInterval(() => {
      if (!state.autoRefresh || !state.admin || document.hidden) return;
      state.countdown--;
      if (state.countdown <= 0) {
        state.countdown = 30;
        refreshActiveView();
      }
      $('#refreshCountdown').textContent = `Live · ${state.countdown}s`;
    }, 1000);
  }

  function stopAutoRefresh() {
    if (state.timerId) clearInterval(state.timerId);
    state.timerId = null;
  }

  // ---------- 1. Overview & Analytics ----------
  async function loadOverview() {
    const data = await api(`/api/admin/overview?range=${encodeURIComponent(state.range)}`);
    state.overviewData = data;
    renderOverview(data);
    renderAnalytics(data);
    renderHealth(data.health);
  }

  function renderLocationBars(el, locations, emptyText) {
    if (!locations || !locations.length) {
      el.innerHTML = `<li class="cell-sub">${esc(emptyText)}</li>`;
      return;
    }
    const max = Math.max(1, ...locations.map(r => (r.visitors || 0) + (r.signups || 0)));
    el.innerHTML = locations.map(r => {
      const total = (r.visitors || 0) + (r.signups || 0);
      const pct = Math.max(5, Math.round((total / max) * 100));
      const detail = `${r.signups || 0} signup${r.signups === 1 ? '' : 's'} · ${r.visitors || 0} visit${r.visitors === 1 ? '' : 's'}`;
      return `<li>
        <div class="bar-row-top"><strong>${esc(r.location)}</strong><span>${esc(detail)}</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
      </li>`;
    }).join('');
  }

  function renderBarList(el, rows, labelKey, countKey, emptyText) {
    if (!rows || !rows.length) {
      el.innerHTML = `<li class="cell-sub">${esc(emptyText)}</li>`;
      return;
    }
    const max = Math.max(1, ...rows.map(r => Number(r[countKey]) || 0));
    el.innerHTML = rows.map(r => {
      const val = Number(r[countKey]) || 0;
      const pct = Math.max(4, Math.round((val / max) * 100));
      return `<li>
        <div class="bar-row-top"><strong>${esc(r[labelKey])}</strong><span>${val.toLocaleString()}</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
      </li>`;
    }).join('');
  }

  function renderOverview(data) {
    const k = data.kpis;
    $('#kpiTotalMembers').textContent = k.totalMembers.toLocaleString();
    $('#kpiMembersDelta').textContent = `+${k.newMembers30d} in 30d · ${k.unreadMessages} unread letters`;
    $('#kpiNewToday').textContent = `+${k.newMembersToday}`;
    $('#kpiNewBreakdown').textContent = `Today: ${k.newMembersToday} · 7d: ${k.newMembers7d} · 30d: ${k.newMembers30d}`;
    $('#kpiActiveNow').textContent = k.activeVisitors5m.toLocaleString();
    $('#kpiPageViews').textContent = k.totalPageViews.toLocaleString();
    $('#kpiUniqueSub').textContent = `${k.uniqueVisitors.toLocaleString()} unique visitors`;
    $('#kpiUniqueVisitors').textContent = k.uniqueVisitors.toLocaleString();
    $('#kpiDeliveryRate').textContent = `${k.emailDeliveryRate}%`;
    $('#kpiDeliverySub').textContent = `${k.emailsSent} sent · ${k.emailsFailed} failed`;

    const badge = $('#sbUnreadBadge');
    if (k.unreadMessages > 0) {
      badge.textContent = String(k.unreadMessages);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }

    $('#lastUpdatedText').textContent = `Updated ${formatTime(data.generatedAt)}`;

    const ICONS = {
      signup: '★',
      trailer: '▶',
      pageview: '◎',
      fanclub: '◆',
      download: '↓',
      cta: '↗',
      email_ok: '✓',
      email_err: '!',
      message: '✉'
    };
    const feed = data.activityFeed || [];
    $('#activityFeed').innerHTML = feed.length
      ? feed.map(item => `
        <li class="feed-item">
          <div class="feed-ico ${esc(item.kind)}">${ICONS[item.kind] || '•'}</div>
          <div class="feed-body">
            <div class="feed-title">${esc(item.title)}</div>
            <div class="feed-detail">${esc(item.detail)}</div>
          </div>
          <span class="feed-time">${esc(timeAgo(item.created_at))}</span>
        </li>`).join('')
      : '<li class="feed-item"><div class="feed-body"><div class="feed-title">No activity recorded yet</div><div class="feed-detail">Live visits and signups will appear here in real time.</div></div></li>';

    renderLocationBars($('#overviewTopLocations'), data.analytics?.topLocations || [], 'No geographic data recorded yet');
    renderTrendChart(data.trend || []);
  }

  function renderTrendChart(trend) {
    const canvas = $('#trendChart');
    if (!canvas || !window.Chart) return;
    const labels = trend.map(t => t.label);
    const views = trend.map(t => t.views);
    const signups = trend.map(t => t.signups);

    if (state.trendChart) {
      state.trendChart.data.labels = labels;
      state.trendChart.data.datasets[0].data = views;
      state.trendChart.data.datasets[1].data = signups;
      state.trendChart.update();
      return;
    }

    state.trendChart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Page Views',
            data: views,
            borderColor: '#D4FF00',
            backgroundColor: 'rgba(212, 255, 0, 0.14)',
            borderWidth: 2.5,
            tension: 0.32,
            fill: true,
            pointRadius: 2.5,
            pointHoverRadius: 5
          },
          {
            label: 'Fan Club Sign-Ups',
            type: 'bar',
            data: signups,
            backgroundColor: 'rgba(52, 211, 153, 0.55)',
            borderRadius: 5,
            maxBarThickness: 18
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: '#b8beaa', boxWidth: 12, font: { family: 'Mona Sans', size: 12 } } }
        },
        scales: {
          x: { ticks: { color: '#7f8672', maxTicksLimit: 8, font: { size: 11 } }, grid: { color: 'rgba(247,247,242,0.05)' } },
          y: { beginAtZero: true, ticks: { color: '#7f8672', precision: 0, font: { size: 11 } }, grid: { color: 'rgba(247,247,242,0.06)' } }
        }
      }
    });
  }

  function renderAnalytics(data) {
    const a = data.analytics || {};
    const pages = a.topPages || [];
    $('#topPagesTbody').innerHTML = pages.length
      ? pages.map(p => `<tr><td class="mono">${esc(p.page_path)}</td><td><strong>${p.views.toLocaleString()}</strong></td><td class="cell-sub">${p.visitors.toLocaleString()}</td></tr>`).join('')
      : '<tr><td colspan="3" class="cell-sub">No page views in this period</td></tr>';

    renderBarList($('#topMoviesList'), a.topMovies, 'label', 'plays', 'No movie trailer plays recorded yet');
    renderLocationBars($('#topLocationsList'), a.topLocations, 'No city/country telemetry recorded yet');
    renderBarList($('#topReferrersList'), a.topReferrers, 'referrer', 'count', 'No referrer data recorded yet');

    const dev = a.devices || { Mobile: 0, Tablet: 0, Desktop: 0 };
    const vals = [dev.Mobile || 0, dev.Tablet || 0, dev.Desktop || 0];
    const canvas = $('#deviceChart');
    if (!canvas || !window.Chart) return;
    if (state.deviceChart) {
      state.deviceChart.data.datasets[0].data = vals;
      state.deviceChart.update();
    } else {
      state.deviceChart = new Chart(canvas.getContext('2d'), {
        type: 'doughnut',
        data: {
          labels: ['Mobile', 'Tablet', 'Desktop'],
          datasets: [{
            data: vals,
            backgroundColor: ['#D4FF00', '#60a5fa', '#34d399'],
            borderColor: '#171b13',
            borderWidth: 3
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '64%',
          plugins: {
            legend: { position: 'bottom', labels: { color: '#b8beaa', boxWidth: 11, padding: 14 } }
          }
        }
      });
    }
  }

  function renderHealth(health) {
    if (!health) return;
    const db = health.database || {};
    const em = health.email || {};
    const ap = health.api || {};
    $('#healthGrid').innerHTML = `
      <div class="health-card">
        <div class="health-head"><strong>Database</strong><span class="badge ${db.ok ? 'good' : 'bad'}">${db.ok ? '● Online' : '● Offline'}</span></div>
        <div class="health-detail">${esc(db.label || '')}${db.latencyMs != null ? ` · ${db.latencyMs} ms` : ''}</div>
      </div>
      <div class="health-card">
        <div class="health-head"><strong>Email</strong><span class="badge ${em.ok ? 'good' : 'bad'}">${em.ok ? '● Ready' : '● Setup'}</span></div>
        <div class="health-detail">${esc(em.label || '')}</div>
      </div>
      <div class="health-card">
        <div class="health-head"><strong>API</strong><span class="badge ${ap.ok ? 'good' : 'bad'}">● Healthy</span></div>
        <div class="health-detail">All routes active</div>
      </div>
    `;
  }

  // ---------- 2. Fan Club Members CRM ----------
  function buildMembersQueryString(extra = {}) {
    const q = { ...state.membersQuery, ...extra };
    const sp = new URLSearchParams();
    Object.entries(q).forEach(([k, v]) => { if (v !== '' && v != null) sp.set(k, String(v)); });
    return sp.toString();
  }

  async function loadMembers() {
    const data = await api(`/api/admin/members?${buildMembersQueryString()}`);
    state.membersData = data;

    const cSel = $('#memberCountryFilter');
    const prevCountry = state.membersQuery.country;
    cSel.innerHTML = '<option value="all">All Countries</option>' +
      (data.countries || []).map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    cSel.value = (data.countries || []).includes(prevCountry) ? prevCountry : 'all';

    $('#membersCountLabel').textContent = `${data.total.toLocaleString()} total member${data.total === 1 ? '' : 's'} matching filters`;
    $('#membersPagerInfo').textContent = `Page ${data.page} of ${data.totalPages} (${data.total} records)`;
    $('#membersPrevBtn').disabled = data.page <= 1;
    $('#membersNextBtn').disabled = data.page >= data.totalPages;

    const list = data.members || [];
    $('#membersTbody').innerHTML = list.length
      ? list.map(m => {
        const geoLoc = formatMemberLocation(m);
        const selCountry = m.selected_country || m.country || '';
        const tel = phoneHref(m.phone);
        const phoneHtml = tel
          ? `<span class="phone-cell"><a class="tel-link mono" href="${esc(tel)}" data-no-drawer="1">${esc(m.phone)}</a><button type="button" class="copy-phone-btn" data-copy-phone="${esc(m.phone)}" data-no-drawer="1" title="Copy phone number">Copy</button></span>`
          : '<span class="cell-sub">—</span>';
        const ageHtml = m.age != null && m.age !== '' ? `<strong>${esc(m.age)}</strong>` : '<span class="cell-sub">—</span>';
        const locHtml = selCountry
          ? `<div class="cell-primary">${esc(selCountry)}</div>${geoLoc && geoLoc.toLowerCase() !== selCountry.toLowerCase() ? `<div class="cell-sub">IP: ${esc(geoLoc)}</div>` : ''}`
          : `<div>${esc(geoLoc || 'Unknown')}</div>`;
        return `
        <tr class="clickable" data-member-id="${esc(m.id)}">
          <td><div class="cell-primary">${esc(m.full_name)}</div>${m.admin_notes ? '<div class="cell-sub">📝 Has admin note</div>' : ''}</td>
          <td>${phoneHtml}</td>
          <td>${esc(m.email)}</td>
          <td>${ageHtml}</td>
          <td>${locHtml}</td>
          <td class="mono">${esc(m.member_code)}</td>
          <td><span class="badge ${esc(m.status)}">${esc(m.status)}</span></td>
          <td style="white-space:nowrap">${esc(formatTime(m.created_at))}</td>
          <td><button type="button" class="btn sm primary" data-reply-member="${esc(m.id)}" data-no-drawer="1">✉ Reply</button></td>
        </tr>`;
      }).join('')
      : '<tr><td colspan="9" class="cell-sub">No Fan Club members match the current filters.</td></tr>';
  }

  async function loadPersonEmailHistory(email, targetUl) {
    if (!targetUl) return;
    if (!email || !email.includes('@')) {
      targetUl.innerHTML = '<li class="cell-sub">No email address on file.</li>';
      return;
    }
    targetUl.innerHTML = '<li class="cell-sub">Loading email history…</li>';
    try {
      const data = await api(`/api/admin/emails?search=${encodeURIComponent(email)}&limit=15`);
      const rows = (data.emails || []).filter(e =>
        String(e.recipient_email || '').toLowerCase() === email.toLowerCase()
      );
      targetUl.innerHTML = rows.length
        ? rows.map(e => `
          <li class="reply-history-item">
            <div class="reply-history-top">
              <span class="badge ${esc(e.status)}">${esc(e.email_type)} · ${e.status === 'sent' ? 'Sent' : 'Failed'}</span>
              <span class="cell-sub">${esc(formatTime(e.created_at))}</span>
            </div>
            <div><strong>${esc(e.subject)}</strong></div>
            ${e.error_message ? `<div class="cell-sub" style="color:var(--bad)">${esc(e.error_message)}</div>` : ''}
          </li>`).join('')
        : '<li class="cell-sub">No emails logged for this address yet.</li>';
    } catch {
      targetUl.innerHTML = '<li class="cell-sub">Could not load email history.</li>';
    }
  }

  function openMemberDrawer(member, focusReply = false) {
    state.activeMember = member;
    $('#drawerMemberCode').textContent = `#${member.member_code}`;
    $('#drawerMemberName').textContent = member.full_name;
    const tel = phoneHref(member.phone);
    $('#drawerPhone').innerHTML = tel
      ? `<span class="phone-cell"><a class="tel-link mono" href="${esc(tel)}">📞 ${esc(member.phone)}</a><button type="button" class="copy-phone-btn" data-copy-phone="${esc(member.phone)}">Copy</button></span>`
      : '—';
    $('#drawerAge').textContent = member.age != null && member.age !== '' ? `${member.age} years old` : '—';
    $('#drawerEmail').innerHTML = member.email
      ? `<span class="phone-cell"><span>${esc(member.email)}</span><button type="button" class="copy-phone-btn" data-copy-phone="${esc(member.email)}">Copy</button></span>`
      : '—';
    $('#drawerSignupLocation').textContent = formatMemberLocation(member) || 'Not detected';
    $('#drawerCountry').textContent = member.selected_country || member.country || '—';
    $('#drawerDeviceRef').textContent = `${member.device_type || 'Desktop'} · via ${member.referrer || 'Direct'}`;
    $('#drawerFilm').textContent = member.favorite_movie || '—';
    $('#drawerCardStyle').textContent = member.card_style ? String(member.card_style).toUpperCase() : 'VOLT';
    $('#drawerInstagram').textContent = member.instagram || '—';
    $('#drawerJoined').textContent = formatTime(member.created_at);
    $('#drawerNote').textContent = member.note || 'No message provided.';
    $('#drawerStatusSelect').value = member.status || 'active';
    $('#drawerAdminNotes').value = member.admin_notes || '';

    $('#memberReplyToBadge').textContent = member.email || '';
    $('#memberReplySubject').value = `Re: Dwayne Johnson Official Fan Club (#${member.member_code})`;
    $('#memberReplyMessage').value = '';
    $('#memberReplyStatus').textContent = '';

    $('#memberDrawerBackdrop').hidden = false;
    document.body.style.overflow = 'hidden';
    loadPersonEmailHistory(member.email, $('#memberEmailHistory'));

    if (focusReply) {
      setTimeout(() => {
        $('#memberReplyForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('#memberReplyMessage')?.focus();
      }, 80);
    } else {
      const bodyEl = $('#memberDrawerBody');
      if (bodyEl) bodyEl.scrollTop = 0;
    }
  }

  function closeMemberDrawer() {
    $('#memberDrawerBackdrop').hidden = true;
    document.body.style.overflow = '';
    state.activeMember = null;
  }

  function extractEmailAddress(str) {
    const s = String(str || '').trim();
    const angle = s.match(/<([^>]+@[^>]+)>/);
    if (angle) return angle[1].trim();
    const plain = s.match(/[^\s<>]+@[^\s<>]+\.[^\s<>]+/);
    return plain ? plain[0].trim() : s;
  }

  function openReplyDrawer(item) {
    state.activeInquiry = item;
    const email = extractEmailAddress(item.email || '');
    $('#replyDrawerRef').textContent = item.application_id ? `#${item.application_id}` : (item.refLabel || 'Direct Response');
    $('#replyDrawerName').textContent = item.name || email || 'Fan Submission';
    $('#replyDrawerEmail').innerHTML = email
      ? `<span class="phone-cell"><span>${esc(email)}</span><button type="button" class="copy-phone-btn" data-copy-phone="${esc(email)}">Copy</button></span>`
      : '—';
    const tel = phoneHref(item.phone);
    $('#replyDrawerPhone').innerHTML = tel
      ? `<span class="phone-cell"><a class="tel-link mono" href="${esc(tel)}">📞 ${esc(item.phone)}</a><button type="button" class="copy-phone-btn" data-copy-phone="${esc(item.phone)}">Copy</button></span>`
      : '<span class="cell-sub">Not provided (older submission)</span>';
    $('#replyDrawerCountry').textContent = item.country || '—';
    $('#replyDrawerDate').textContent = formatTime(item.created_at);
    $('#replyDrawerSubjectMeta').textContent = item.subject || 'Fan Letter';
    $('#replyDrawerOriginalMsg').textContent = item.message || '(No message text)';

    const baseSubj = String(item.subject || 'Your Message to Dwayne Johnson Official Fan Club').replace(/^re:\s*/i, '');
    $('#inquiryReplySubject').value = `Re: ${baseSubj}`;
    $('#inquiryReplyMessage').value = '';
    $('#inquiryReplyStatus').textContent = '';

    $('#replyDrawerBackdrop').hidden = false;
    document.body.style.overflow = 'hidden';
    loadPersonEmailHistory(email, $('#inquiryEmailHistory'));
    setTimeout(() => $('#inquiryReplyMessage')?.focus(), 80);
  }

  function closeReplyDrawer() {
    $('#replyDrawerBackdrop').hidden = true;
    document.body.style.overflow = '';
    state.activeInquiry = null;
  }

  // ---------- 3. Mails & Inbox (Live Hostinger IMAP + Form Inquiries + Outgoing Logs) ----------
  async function loadImapInbox() {
    const btn = $('#refreshImapBtn');
    const notice = $('#imapNotice');
    const tbody = $('#imapTbody');
    btn.disabled = true;
    btn.textContent = 'Syncing…';
    try {
      const sp = new URLSearchParams({
        page: String(state.imapQuery.page),
        limit: String(state.imapQuery.limit),
        filter: state.imapQuery.filter,
        search: state.imapQuery.search
      });
      const data = await api(`/api/admin/inbox?${sp.toString()}`);
      state.imapLoaded = true;
      state.imapData = data;
      $('#imapMailboxLabel').textContent = data.configured
        ? `Connected to ${data.mailbox} · ${data.total ?? 0} matching mails (${data.mailboxTotal ?? data.total ?? 0} total in INBOX · ${data.unreadCount ?? 0} unread)`
        : 'Hostinger IMAP not configured yet';

      if (!data.configured && data.notice) {
        notice.textContent = data.notice;
        notice.hidden = false;
      } else if (data.error) {
        notice.textContent = data.error;
        notice.hidden = false;
      } else {
        notice.hidden = true;
      }

      const curPage = data.page || 1;
      const totalPages = data.totalPages || 1;
      $('#imapPagerInfo').textContent = `Page ${curPage} of ${totalPages} (${data.total ?? 0} emails)`;
      $('#imapPrevBtn').disabled = curPage <= 1;
      $('#imapNextBtn').disabled = curPage >= totalPages;

      const isSentView = state.imapQuery.filter === 'sent';
      const colHead = $('#imapFromColHeader');
      if (colHead) colHead.textContent = isSentView ? 'To (Recipient)' : 'From / Fan Email';

      const list = data.emails || [];
      tbody.innerHTML = list.length
        ? list.map(e => {
          if (isSentView || e.isSent) {
            return `
            <tr class="clickable imap-row" data-imap-uid="${esc(e.uid)}" data-imap-folder="${esc(e.folder || 'INBOX.Sent')}">
              <td><span class="badge sent">📤 Sent</span></td>
              <td style="max-width:260px;word-break:break-word"><strong>${esc(e.to || '—')}</strong><div class="cell-sub">From: ${esc(e.from)}</div></td>
              <td>${esc(e.subject)}</td>
              <td style="white-space:nowrap">${esc(formatTime(e.date))}</td>
            </tr>`;
          }
          const replySub = e.replyTo && e.replyTo.toLowerCase() !== e.from.toLowerCase()
            ? `<div class="cell-sub" style="color:var(--lime)">Fan: ${esc(e.replyTo)}</div>`
            : '';
          const folderTag = e.isJunk ? ' <span class="badge warn">Spam/Junk</span>' : '';
          return `
          <tr class="clickable imap-row ${e.unread ? 'unread' : ''}" data-imap-uid="${esc(e.uid)}" data-imap-folder="${esc(e.folder || 'INBOX')}">
            <td><span class="badge ${e.unread ? 'active' : 'neutral'}">${e.unread ? 'Unread' : 'Read'}</span>${folderTag}</td>
            <td style="max-width:260px;word-break:break-word"><strong>${esc(e.from)}</strong>${replySub}</td>
            <td>${esc(e.subject)}</td>
            <td style="white-space:nowrap">${esc(formatTime(e.date))}</td>
          </tr>`;
        }).join('')
        : `<tr><td colspan="4" class="cell-sub">${data.configured ? (isSentView ? 'No sent emails in INBOX.Sent yet — replies sent from /admin will appear here automatically.' : 'No emails match this filter in your Hostinger mailbox.') : 'Configure IMAP_* env vars in Vercel to view incoming Hostinger emails here.'}</td></tr>`;
    } catch (err) {
      notice.textContent = err.message || 'Could not load Hostinger IMAP inbox.';
      notice.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = '↻ Refresh Inbox';
    }
  }

  async function openImapEmail(uid, folder = 'INBOX') {
    $('#readerSubject').textContent = 'Loading message…';
    $('#readerFrom').textContent = '—';
    $('#readerReplyToBox').hidden = true;
    $('#readerTo').textContent = '—';
    $('#readerDate').textContent = '—';
    $('#readerBodyWrap').textContent = 'Fetching full email body from Hostinger…';
    $('#emailReaderBackdrop').hidden = false;
    document.body.style.overflow = 'hidden';
    try {
      const data = await api(`/api/admin/inbox?uid=${encodeURIComponent(uid)}&folder=${encodeURIComponent(folder)}`);
      const em = data.email;
      state.activeImapEmail = em;
      $('#readerSubject').textContent = em.subject || '(No Subject)';
      $('#readerFrom').textContent = em.from || '—';
      if (em.replyTo) {
        $('#readerReplyTo').textContent = em.replyTo;
        $('#readerReplyToBox').hidden = false;
      } else {
        $('#readerReplyToBox').hidden = true;
      }
      $('#readerTo').textContent = em.to || '—';
      $('#readerDate').textContent = formatTime(em.date);
      if (em.html) {
        const wrap = $('#readerBodyWrap');
        wrap.className = '';
        wrap.innerHTML = '<iframe class="imap-iframe" sandbox="allow-same-origin" title="Email preview"></iframe>';
        wrap.querySelector('iframe').srcdoc = em.html;
      } else {
        const wrap = $('#readerBodyWrap');
        wrap.className = 'imap-body-box';
        wrap.textContent = em.text || '(Empty email body)';
      }
    } catch (err) {
      $('#readerBodyWrap').className = 'imap-body-box';
      $('#readerBodyWrap').textContent = `Error loading message: ${err.message}`;
    }
  }

  function closeEmailReader() {
    $('#emailReaderBackdrop').hidden = true;
    document.body.style.overflow = '';
  }

  async function loadMessages() {
    const sp = new URLSearchParams({ filter: state.inboxFilter, search: state.inboxSearch });
    const data = await api(`/api/admin/messages?${sp.toString()}`);
    const list = data.messages || [];
    state.messagesList = list;
    $('#inboxSummary').textContent = `${list.length} submission${list.length === 1 ? '' : 's'} shown · ${data.unreadCount} unread — click Reply to respond directly`;
    const badge = $('#sbUnreadBadge');
    if (data.unreadCount > 0) {
      badge.textContent = String(data.unreadCount);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
    $('#messagesList').innerHTML = list.length
      ? list.map(m => {
        const tel = phoneHref(m.phone);
        const phoneTag = tel ? ` · <a class="tel-link mono" href="${esc(tel)}">${esc(m.phone)}</a>` : '';
        return `
        <article class="msg-card ${m.read_status ? '' : 'unread'}">
          <div class="msg-head">
            <div>
              <strong>${esc(m.name)}</strong> <span class="cell-sub">&lt;${esc(m.email)}&gt;${phoneTag}${m.country ? ` · ${esc(m.country)}` : ''}</span>
              <div class="cell-sub" style="margin-top:2px"><strong>${esc(m.subject)}</strong> · ${esc(formatTime(m.created_at))}${m.application_id ? ` · <span class="mono">#${esc(m.application_id)}</span>` : ''}</div>
            </div>
            <span class="badge ${m.read_status ? 'neutral' : 'active'}">${m.read_status ? 'Read' : 'Unread'}</span>
          </div>
          <div class="msg-body">${esc(m.message)}</div>
          <div class="msg-actions">
            <button type="button" class="btn sm primary" data-reply-msg="${esc(m.id)}">✉ View Details &amp; Reply</button>
            <button type="button" class="btn sm" data-toggle-read="${esc(m.id)}" data-next-read="${!m.read_status}">${m.read_status ? 'Mark Unread' : '✓ Mark as Read'}</button>
            <button type="button" class="btn sm danger" data-delete-msg="${esc(m.id)}">Delete</button>
          </div>
        </article>`;
      }).join('')
      : '<p class="cell-sub">No website form inquiries match this filter.</p>';
  }

  async function loadEmails() {
    const sp = new URLSearchParams({ status: state.emailFilter.status, search: state.emailFilter.search });
    const data = await api(`/api/admin/emails?${sp.toString()}`);
    const s = data.summary || { sent: 0, failed: 0, deliveryRate: 100 };
    $('#emSentCount').textContent = s.sent.toLocaleString();
    $('#emFailedCount').textContent = s.failed.toLocaleString();
    $('#emRateLabel').textContent = `${s.deliveryRate}%`;
    $('#emailProviderLabel').textContent = data.config?.configured
      ? `Provider: ${data.config.provider} · Sender: ${data.config.sender}`
      : 'Email provider unconfigured (set RESEND_API_KEY or HOSTINGER_SMTP_USER/PASS)';

    const rows = data.emails || [];
    $('#emailsTbody').innerHTML = rows.length
      ? rows.map(e => `
        <tr>
          <td><strong>${esc(e.recipient_email)}</strong></td>
          <td><span class="badge neutral">${esc(e.email_type)}</span></td>
          <td>${esc(e.subject)}</td>
          <td><span class="badge ${esc(e.status)}">${e.status === 'sent' ? '✓ Sent' : '✕ Failed'}</span></td>
          <td style="white-space:nowrap">${esc(formatTime(e.created_at))}</td>
          <td class="cell-sub" style="max-width:240px">${esc(e.error_message || '—')}</td>
          <td>${e.status === 'failed' && e.can_retry ? `<button type="button" class="btn sm primary" data-retry-email="${esc(e.id)}">↻ Retry</button>` : '<span class="cell-sub">—</span>'}</td>
        </tr>`).join('')
      : '<tr><td colspan="7" class="cell-sub">No outgoing email logs found.</td></tr>';
  }

  async function loadSettings() {
    const data = await api('/api/admin/settings');
    const s = data.settings || {};
    $('#toggleBannerEnabled').checked = Boolean(s.announcement_banner_enabled);
    $('#bannerTextInput').value = s.announcement_banner_text || '';
    $('#toggleFanclubOpen').checked = s.fanclub_signups_open !== false;
  }

  // ---------- Event Listeners ----------
  $('#togglePwBtn').addEventListener('click', () => {
    const inp = $('#loginPassword');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('#togglePwBtn').textContent = show ? 'Hide' : 'Show';
  });

  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('#loginError');
    errEl.hidden = true;
    const btn = $('#loginSubmit');
    btn.disabled = true;
    btn.textContent = 'Verifying…';
    try {
      const res = await api('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({
          email: $('#loginEmail').value.trim(),
          password: $('#loginPassword').value
        })
      });
      $('#loginPassword').value = '';
      showDashboard(res.admin);
      toast('Signed in to Command Center.');
    } catch (err) {
      errEl.textContent = err.message || 'Sign-in failed.';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In to Command Center →';
    }
  });

  async function doLogout() {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch {}
    showLogin();
    toast('Signed out securely.');
  }
  $('#logoutBtn').addEventListener('click', doLogout);
  $('#mobileLogoutBtn').addEventListener('click', doLogout);

  $('#collapseSidebar').addEventListener('click', () => {
    $('#sidebar').classList.toggle('is-collapsed');
  });

  $$('.nav-item, #mobileNav button').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  $$('[data-jump-view]').forEach(card => {
    card.addEventListener('click', () => switchView(card.dataset.jumpView));
  });

  $$('#mailSubtabs .subtab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchMailTab(btn.dataset.mailtab));
  });

  $('#manualRefreshBtn').addEventListener('click', () => {
    state.countdown = 30;
    refreshActiveView();
    toast('Data refreshed.');
  });

  $('#toggleAutoRefreshBtn').addEventListener('click', () => {
    state.autoRefresh = !state.autoRefresh;
    $('#toggleAutoRefreshBtn').textContent = state.autoRefresh ? 'Pause' : 'Resume';
    $('#refreshCountdown').textContent = state.autoRefresh ? `Live · ${state.countdown}s` : 'Paused';
  });

  $$('#overviewRangePills .pill-btn, #analyticsRangePills .pill-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.range = btn.dataset.range;
      $$('#overviewRangePills .pill-btn, #analyticsRangePills .pill-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.range === state.range);
      });
      loadOverview();
    });
  });

  // Members CRM Controls
  let searchTimer = null;
  $('#memberSearch').addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.membersQuery.search = e.target.value.trim();
      state.membersQuery.page = 1;
      loadMembers();
    }, 240);
  });
  $('#memberStatusFilter').addEventListener('change', e => { state.membersQuery.status = e.target.value; state.membersQuery.page = 1; loadMembers(); });
  $('#memberCountryFilter').addEventListener('change', e => { state.membersQuery.country = e.target.value; state.membersQuery.page = 1; loadMembers(); });
  $('#memberDateFilter').addEventListener('change', e => { state.membersQuery.dateRange = e.target.value; state.membersQuery.page = 1; loadMembers(); });
  $('#membersPrevBtn').addEventListener('click', () => { if (state.membersQuery.page > 1) { state.membersQuery.page--; loadMembers(); } });
  $('#membersNextBtn').addEventListener('click', () => { if (state.membersData && state.membersQuery.page < state.membersData.totalPages) { state.membersQuery.page++; loadMembers(); } });

  $$('#view-members th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.dataset.sort;
      if (state.membersQuery.sortBy === col) {
        state.membersQuery.sortDir = state.membersQuery.sortDir === 'desc' ? 'asc' : 'desc';
      } else {
        state.membersQuery.sortBy = col;
        state.membersQuery.sortDir = 'desc';
      }
      state.membersQuery.page = 1;
      loadMembers();
    });
  });

  $('#exportMembersBtn').addEventListener('click', () => {
    window.location.href = `/api/admin/members?${buildMembersQueryString({ format: 'csv' })}`;
  });

  async function runResendHistorySync(btn, defaultLabel) {
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = 'Syncing…';
    try {
      const [resendRes, imapRes] = await Promise.all([
        api('/api/admin/emails', {
          method: 'POST',
          body: JSON.stringify({ action: 'sync_resend' })
        }).catch(err => ({ ok: false, error: err.message })),
        api('/api/admin/inbox', {
          method: 'POST',
          body: JSON.stringify({ action: 'sync_imap' })
        }).catch(err => ({ ok: false, error: err.message }))
      ]);
      const addedMembers = (resendRes.syncedMembers || 0) + (imapRes.syncedMembers || 0);
      const addedLetters = (resendRes.syncedMessages || 0) + (imapRes.syncedMessages || 0);
      toast(`Sync complete: +${addedMembers} members, +${addedLetters} letters across Resend & Hostinger.`);
      await refreshActiveView();
    } catch (err) {
      toast(err.message || 'History sync failed.', true);
    } finally {
      btn.disabled = false;
      btn.textContent = defaultLabel;
    }
  }
  $('#syncResendMembersBtn')?.addEventListener('click', () => runResendHistorySync($('#syncResendMembersBtn'), '↻ Sync Past Signups'));
  $('#syncResendEmailsBtn')?.addEventListener('click', () => runResendHistorySync($('#syncResendEmailsBtn'), '↻ Sync Resend'));

  // Global one-click Copy Phone convenience (works in Members table + Detail Drawer)
  document.addEventListener('click', async e => {
    const copyBtn = e.target.closest('[data-copy-phone]');
    if (!copyBtn) return;
    e.stopPropagation();
    const num = copyBtn.dataset.copyPhone || '';
    if (!num) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(num);
      } else {
        const ta = document.createElement('textarea');
        ta.value = num;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast(`Copied: ${num}`);
    } catch {
      toast('Could not copy to clipboard.', true);
    }
  });

  $('#membersTbody').addEventListener('click', e => {
    const replyBtn = e.target.closest('[data-reply-member]');
    if (replyBtn && state.membersData) {
      e.stopPropagation();
      const m = state.membersData.members.find(x => String(x.id) === replyBtn.dataset.replyMember);
      if (m) openMemberDrawer(m, true);
      return;
    }
    if (e.target.closest('[data-no-drawer]')) return; // Allow tel: phone link to dial directly
    const tr = e.target.closest('tr[data-member-id]');
    if (!tr || !state.membersData) return;
    const m = state.membersData.members.find(x => String(x.id) === tr.dataset.memberId);
    if (m) openMemberDrawer(m, false);
  });

  $('#closeDrawerBtn').addEventListener('click', closeMemberDrawer);
  $('#memberDrawerBackdrop').addEventListener('click', e => { if (e.target === $('#memberDrawerBackdrop')) closeMemberDrawer(); });

  $('#closeReplyDrawerBtn').addEventListener('click', closeReplyDrawer);
  $('#replyDrawerBackdrop').addEventListener('click', e => { if (e.target === $('#replyDrawerBackdrop')) closeReplyDrawer(); });

  $('#closeReaderBtn').addEventListener('click', closeEmailReader);
  $('#emailReaderBackdrop').addEventListener('click', e => { if (e.target === $('#emailReaderBackdrop')) closeEmailReader(); });

  $('#readerReplyBtn').addEventListener('click', () => {
    if (!state.activeImapEmail) return;
    const em = state.activeImapEmail;
    const targetAddr = extractEmailAddress(em.replyTo || em.from || '');
    const subjNameMatch = String(em.subject || '').match(/^\[[^\]]+\]\s*(.+?)\s+[—–-]/);
    const displayName = subjNameMatch ? subjNameMatch[1].trim() : (em.replyTo || em.from || 'Email Sender');
    closeEmailReader();
    openReplyDrawer({
      name: displayName,
      email: targetAddr,
      phone: '',
      country: 'Hostinger Mailbox',
      subject: em.subject || 'Your Email',
      message: em.text || '(HTML email — see Hostinger reader)',
      created_at: em.date,
      refLabel: 'Hostinger Reply'
    });
  });

  $('#memberReplyForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (!state.activeMember) return;
    const btn = $('#memberReplySendBtn');
    const st = $('#memberReplyStatus');
    const subject = $('#memberReplySubject').value.trim();
    const message = $('#memberReplyMessage').value.trim();
    if (!message) {
      st.textContent = 'Please type a message first.';
      st.style.color = 'var(--bad)';
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Sending…';
    st.textContent = '';
    try {
      const res = await api('/api/admin/emails', {
        method: 'POST',
        body: JSON.stringify({
          action: 'send_reply',
          to: state.activeMember.email,
          recipientName: state.activeMember.full_name,
          memberCode: state.activeMember.member_code,
          subject,
          message
        })
      });
      st.textContent = `✓ ${res.message}`;
      st.style.color = 'var(--good)';
      $('#memberReplyMessage').value = '';
      toast(res.message);
      loadPersonEmailHistory(state.activeMember.email, $('#memberEmailHistory'));
    } catch (err) {
      st.textContent = `✕ ${err.message}`;
      st.style.color = 'var(--bad)';
      toast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send Reply →';
    }
  });

  $('#inquiryReplyForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (!state.activeInquiry) return;
    const btn = $('#inquiryReplySendBtn');
    const st = $('#inquiryReplyStatus');
    const subject = $('#inquiryReplySubject').value.trim();
    const message = $('#inquiryReplyMessage').value.trim();
    const email = extractEmailAddress(state.activeInquiry.email || '');
    if (!message) {
      st.textContent = 'Please type a response first.';
      st.style.color = 'var(--bad)';
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Sending…';
    st.textContent = '';
    try {
      const res = await api('/api/admin/emails', {
        method: 'POST',
        body: JSON.stringify({
          action: 'send_reply',
          to: email,
          recipientName: state.activeInquiry.name || '',
          memberCode: state.activeInquiry.application_id || '',
          messageId: state.activeInquiry.id || undefined,
          subject,
          message
        })
      });
      st.textContent = `✓ ${res.message}`;
      st.style.color = 'var(--good)';
      $('#inquiryReplyMessage').value = '';
      toast(res.message);
      loadPersonEmailHistory(email, $('#inquiryEmailHistory'));
      if (state.activeInquiry.id) loadMessages();
    } catch (err) {
      st.textContent = `✕ ${err.message}`;
      st.style.color = 'var(--bad)';
      toast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send Reply →';
    }
  });

  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('#emailReaderBackdrop').hidden) closeEmailReader();
    else if (!$('#replyDrawerBackdrop').hidden) closeReplyDrawer();
    else if (!$('#memberDrawerBackdrop').hidden) closeMemberDrawer();
  });

  $('#drawerSaveBtn').addEventListener('click', async () => {
    if (!state.activeMember) return;
    const btn = $('#drawerSaveBtn');
    btn.disabled = true;
    try {
      const res = await api('/api/admin/members', {
        method: 'PATCH',
        body: JSON.stringify({
          id: state.activeMember.id,
          status: $('#drawerStatusSelect').value,
          admin_notes: $('#drawerAdminNotes').value
        })
      });
      state.activeMember = res.member;
      toast('Member record updated.');
      await loadMembers();
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  $('#drawerResendBtn').addEventListener('click', async () => {
    if (!state.activeMember) return;
    const btn = $('#drawerResendBtn');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      const res = await api('/api/admin/members', {
        method: 'POST',
        body: JSON.stringify({ action: 'resend_welcome', id: state.activeMember.id })
      });
      toast(res.message || 'Welcome email resent.');
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '✉ Resend Welcome';
    }
  });

  $('#drawerDeleteBtn').addEventListener('click', async () => {
    if (!state.activeMember) return;
    if (!confirm(`Permanently delete ${state.activeMember.full_name} (#${state.activeMember.member_code})?`)) return;
    try {
      await api(`/api/admin/members?id=${encodeURIComponent(state.activeMember.id)}`, { method: 'DELETE' });
      closeMemberDrawer();
      toast('Member deleted.');
      await loadMembers();
    } catch (err) {
      toast(err.message, true);
    }
  });

  // IMAP & Mails Listeners
  $('#refreshImapBtn').addEventListener('click', () => loadImapInbox());
  $$('#imapFilterPills .pill-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.imapQuery.filter = btn.dataset.ifilter;
      state.imapQuery.page = 1;
      $$('#imapFilterPills .pill-btn').forEach(b => b.classList.toggle('active', b === btn));
      loadImapInbox();
    });
  });
  let imapSearchTimer = null;
  $('#imapSearch')?.addEventListener('input', e => {
    clearTimeout(imapSearchTimer);
    imapSearchTimer = setTimeout(() => {
      state.imapQuery.search = e.target.value.trim();
      state.imapQuery.page = 1;
      loadImapInbox();
    }, 280);
  });
  $('#imapPrevBtn')?.addEventListener('click', () => {
    if (state.imapQuery.page > 1) { state.imapQuery.page--; loadImapInbox(); }
  });
  $('#imapNextBtn')?.addEventListener('click', () => {
    if (state.imapData && state.imapQuery.page < state.imapData.totalPages) { state.imapQuery.page++; loadImapInbox(); }
  });
  $('#imapTbody').addEventListener('click', e => {
    const tr = e.target.closest('tr[data-imap-uid]');
    if (tr) openImapEmail(tr.dataset.imapUid, tr.dataset.imapFolder || 'INBOX');
  });

  $$('#emailStatusPills .pill-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.emailFilter.status = btn.dataset.estatus;
      $$('#emailStatusPills .pill-btn').forEach(b => b.classList.toggle('active', b === btn));
      loadEmails();
    });
  });
  let emTimer = null;
  $('#emailSearch').addEventListener('input', e => {
    clearTimeout(emTimer);
    emTimer = setTimeout(() => { state.emailFilter.search = e.target.value.trim(); loadEmails(); }, 240);
  });

  $('#broadcastForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const audience = $('#broadcastAudience').value;
    const subject = $('#broadcastSubject').value.trim();
    const message = $('#broadcastMessage').value.trim();
    const st = $('#broadcastStatus');
    const btn = $('#broadcastSendBtn');
    if (!subject || !message) {
      st.textContent = 'Please enter both a subject and a message.';
      st.style.color = 'var(--bad)';
      return;
    }
    const audLabel = audience === 'all' ? 'ALL signups (Fan Club Members + Fan Letters)' : 'all Fan Club Members';
    if (!confirm(`Send this email from contact@dwaynejohnsonofficial.com to ${audLabel}?`)) return;

    btn.disabled = true;
    btn.textContent = 'Sending to all…';
    st.textContent = '';
    try {
      const res = await api('/api/admin/emails', {
        method: 'POST',
        body: JSON.stringify({ action: 'broadcast', audience, subject, message })
      });
      st.textContent = `✓ ${res.message}`;
      st.style.color = 'var(--good)';
      $('#broadcastSubject').value = '';
      $('#broadcastMessage').value = '';
      toast(res.message);
      await loadEmails();
    } catch (err) {
      st.textContent = `✕ ${err.message}`;
      st.style.color = 'var(--bad)';
      toast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '📢 Send to All Signups →';
    }
  });

  $('#testEmailForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#sendTestEmailBtn');
    const st = $('#testEmailStatus');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    st.textContent = '';
    try {
      const res = await api('/api/admin/emails', {
        method: 'POST',
        body: JSON.stringify({ action: 'send_test', recipient: $('#testEmailInput').value.trim() })
      });
      st.textContent = `✓ ${res.message}`;
      st.style.color = 'var(--good)';
      toast(res.message);
      await loadEmails();
    } catch (err) {
      st.textContent = `✕ ${err.message}`;
      st.style.color = 'var(--bad)';
      toast(err.message, true);
      await loadEmails();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send Test →';
    }
  });

  $('#emailsTbody').addEventListener('click', async e => {
    const btn = e.target.closest('[data-retry-email]');
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = 'Retrying…';
    try {
      const res = await api('/api/admin/emails', {
        method: 'POST',
        body: JSON.stringify({ action: 'retry', id: Number(btn.dataset.retryEmail) })
      });
      toast(res.message);
      await loadEmails();
    } catch (err) {
      toast(err.message, true);
      await loadEmails();
    }
  });

  $('#saveSettingsBtn').addEventListener('click', async () => {
    const btn = $('#saveSettingsBtn');
    btn.disabled = true;
    try {
      await api('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({
          announcement_banner_enabled: $('#toggleBannerEnabled').checked,
          announcement_banner_text: $('#bannerTextInput').value.trim(),
          fanclub_signups_open: $('#toggleFanclubOpen').checked
        })
      });
      toast('Live site toggles saved.');
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  $$('#inboxFilterPills .pill-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.inboxFilter = btn.dataset.mfilter;
      $$('#inboxFilterPills .pill-btn').forEach(b => b.classList.toggle('active', b === btn));
      loadMessages();
    });
  });

  let inqTimer = null;
  $('#inquirySearch')?.addEventListener('input', e => {
    clearTimeout(inqTimer);
    inqTimer = setTimeout(() => { state.inboxSearch = e.target.value.trim(); loadMessages(); }, 240);
  });

  $('#exportMessagesBtn').addEventListener('click', () => {
    window.location.href = `/api/admin/messages?format=csv&filter=${encodeURIComponent(state.inboxFilter)}&search=${encodeURIComponent(state.inboxSearch)}`;
  });

  $('#messagesList').addEventListener('click', async e => {
    const replyBtn = e.target.closest('[data-reply-msg]');
    if (replyBtn) {
      const msg = state.messagesList.find(x => String(x.id) === replyBtn.dataset.replyMsg);
      if (msg) openReplyDrawer(msg);
      return;
    }
    const toggleBtn = e.target.closest('[data-toggle-read]');
    if (toggleBtn) {
      try {
        await api('/api/admin/messages', {
          method: 'PATCH',
          body: JSON.stringify({ id: Number(toggleBtn.dataset.toggleRead), read_status: toggleBtn.dataset.nextRead === 'true' })
        });
        await loadMessages();
      } catch (err) { toast(err.message, true); }
      return;
    }
    const delBtn = e.target.closest('[data-delete-msg]');
    if (delBtn) {
      if (!confirm('Delete this inquiry permanently?')) return;
      try {
        await api(`/api/admin/messages?id=${encodeURIComponent(delBtn.dataset.deleteMsg)}`, { method: 'DELETE' });
        toast('Inquiry deleted.');
        await loadMessages();
      } catch (err) { toast(err.message, true); }
    }
  });

  // ---------- Initial Session Check ----------
  (async () => {
    try {
      const res = await fetch('/api/admin/me', { credentials: 'same-origin', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok && data.admin) {
        showDashboard(data.admin);
      } else {
        showLogin();
      }
    } catch {
      showLogin();
    }
  })();
})();
