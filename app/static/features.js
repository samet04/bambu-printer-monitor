/* Printer Monitor – extra features in the UI:
   history & statistics, maintenance, power/cost chips, room climate, "almost done" notice,
   screensaver (camera + progress) and night mode. */
(function () {
  const P = window.PM, { $, esc, svg, fmt, dur, hm } = P;
  const t = (k, v) => I18N.t(k, v);
  const money = (x) => {
    if (x == null) return '–';
    const cur = ((P.cfg().costs || {}).currency || 'EUR').toUpperCase();
    try { return x.toLocaleString(I18N.locale, { style: 'currency', currency: cur }); } catch (e) { return fmt(x, 2) + ' ' + cur; }
  };
  const num = (x) => { const f = parseFloat(x); return isNaN(f) ? null : f; };
  const I = {
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    coin: '<circle cx="12" cy="12" r="8.5"/><path d="M14.8 9.2A3.3 3.3 0 0 0 12 8c-1.7 0-3 .9-3 2.1s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2a3.3 3.3 0 0 1-2.8-1.2M12 6.5V8M12 16v1.5"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>'
  };
  const chip = (ic, val, sub, cls) => '<div class="chip' + (cls ? ' ' + cls : '') + '">' + svg(I[ic] || P.IC[ic], 22) + '<b>' + val + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';

  /* ───────── Chips: power & cost ───────── */
  window.PMX = {
    chips(active) {
      const S = P.state(), C = P.cfg(), x = S.x || {};
      let h = '';
      const p = C.power || {};
      if (p.enabled && p.power && x[p.power]) {
        const w = num(x[p.power].s);
        if (w != null) h += chip('bolt', fmt(w) + ' W', t('job.power'));
      }
      const j = ((S.config || {}).live || {}).job;
      if (active && j && C.costs && C.costs.enabled && j.cost) {
        h += chip('coin', '≈ ' + money(j.cost), j.kwh != null ? fmt(j.kwh, 2) + ' kWh' : t('job.cost_sofar'));
      }
      return h;
    }
  };

  /* ───────── Header: room climate, buttons, maintenance badge ───────── */
  let soonKey = null;
  P.onRender((S) => {
    const C = P.cfg(), x = S.x || {}, rm = C.room || {};
    const el = $('#room');
    if (rm.enabled) {
      const parts = [];
      const tp = x[rm.temp], h = x[rm.hum], c = x[rm.co2];
      if (tp && num(tp.s) != null) parts.push(fmt(num(tp.s), 1) + '°');
      if (h && num(h.s) != null) parts.push(fmt(num(h.s)) + ' %');
      if (c && num(c.s) != null) {
        const val = num(c.s), cls = val >= 1500 ? 'bad' : val >= 1000 ? 'wr' : '';
        parts.push('<b class="co2 ' + cls + '">' + fmt(val) + ' ppm</b>');
      }
      el.hidden = !parts.length;
      const html = parts.length ? '<i>' + t('hdr.room') + '</i> ' + parts.join(' · ') : '';
      if (el._h !== html) { el._h = html; el.innerHTML = html; }
    } else el.hidden = true;

    $('#btn-hist').hidden = !C.history;
    $('#btn-maint').hidden = !C.maintenance;
    const due = ((S.config || {}).live || {}).maintenance_due || 0;
    const b = $('#maint-badge'); b.hidden = !due; b.textContent = due;
    $('#btn-maint').classList.toggle('due', !!due);

    // "almost done" notice
    const st = P.s('print_status'), rem = P.n('remaining_time'), w = C.warn || {};
    if (C.toast && w.soon && st === 'running' && rem != null && rem > 0 && rem * 60 <= w.soon) {
      const key = P.s('start_time') || P.s('subtask_name');
      if (soonKey !== key) { soonKey = key; P.toast(t('toast.soon'), t('toast.soon_txt', { n: (P.jobName() || t('job.default')).replace(/_/g, ' '), m: Math.max(1, Math.round(rem * 60)) }), false); }
    }
    saverTick(); nightTick();
  });

  /* ───────── History & statistics ───────── */
  let histTab = 'list', histData = null;
  const RES = { finish: ['res.finish', 'ok'], failed: ['res.failed', 'bad'], cancel: ['res.cancel', 'wr'] };
  function dt(iso) { const d = new Date(iso); return d.toLocaleDateString(I18N.locale, { day: '2-digit', month: '2-digit', year: '2-digit' }) + ' · ' + hm(d); }
  const kgOrG = (g) => (g >= 1000 ? fmt(g / 1000, 2) + ' kg' : fmt(g) + ' g');
  function histHtml() {
    const j = histData;
    const tabs = '<div class="seg mtabs2">' + [['list', 'hist.list'], ['stats', 'hist.stats']].map(([k, l]) => '<button data-ht="' + k + '" class="' + (histTab === k ? 'act' : '') + '">' + t(l) + '</button>').join('') + '</div>';
    let body = '';
    if (!j) body = '<div class="empty-m">' + t('loading') + '</div>';
    else if (histTab === 'list') {
      if (!j.jobs.length) body = '<div class="empty-m">' + t('hist.empty') + '</div>';
      else body = '<div class="jl"><div class="jr jh"><span>' + t('hist.date') + '</span><span>' + t('hist.job') + '</span><span>' + t('hist.dur') + '</span><span>' + t('hist.fil') + '</span><span>' + t('hist.energy') + '</span><span>' + t('hist.cost') + '</span><span>' + t('hist.result') + '</span></div>' +
        j.jobs.map((x) => {
          const r = RES[x.result] || ['–', ''];
          const dots = (x.fil || []).map((f) => '<i style="background:' + esc(f.color || '#888') + '" title="' + esc((f.slot || '') + ' ' + (f.type || '') + ' ' + fmt(f.g, 1) + ' g') + '"></i>').join('');
          return '<div class="jr"><span class="mut">' + dt(x.start) + '</span><span class="nm" title="' + esc(x.name) + '">' + esc((x.name || '').replace(/_/g, ' ')) + (x.imported ? ' <em>' + t('hist.from_ha') + '</em>' : '') + '</span>' +
            '<span>' + dur(x.hours) + ' h</span><span><span class="dots">' + dots + '</span>' + (x.g ? fmt(x.g, x.g < 100 ? 1 : 0) + ' g' : '–') + '</span>' +
            '<span>' + (x.kwh != null ? fmt(x.kwh, 2) + ' kWh' : '<span class="mut" title="' + esc(t('hist.est')) + '">≈ ' + fmt((x.hours || 0) * (j.costs.watts || 0) / 1000, 2) + ' kWh</span>') + '</span>' +
            '<span>' + money(x.cost) + '</span><span><b class="rb ' + r[1] + '">' + (r[0] === '–' ? '–' : t(r[0])) + (x.result !== 'finish' && x.progress != null ? ' · ' + fmt(x.progress) + ' %' : '') + '</b></span></div>';
        }).join('') + '</div>';
    } else {
      const S = j.stats;
      const card = (title, a) => '<div class="scard"><h4>' + t(title) + '</h4><div class="sbig">' + a.prints + '<small> ' + t('st.prints') + '</small></div>' +
        '<div class="srow"><span>' + t('st.success') + '</span><b>' + (a.rate == null ? '–' : a.rate + ' %') + '</b></div>' +
        '<div class="srow"><span>' + t('st.time') + '</span><b>' + dur(a.hours) + ' h</b></div>' +
        '<div class="srow"><span>' + t('st.fil') + '</span><b>' + kgOrG(a.g) + '</b></div>' +
        '<div class="srow"><span>' + t('st.energy') + '</span><b>' + (a.kwh ? fmt(a.kwh, 1) + ' kWh' : '–') + '</b></div>' +
        '<div class="srow"><span>' + t('st.cost') + '</span><b>' + money(a.cost) + '</b></div></div>';
      const max = Math.max(1, ...j.days.map((d) => d.hours));
      const bars = j.days.map((d, i) => {
        const h = d.hours / max * 100, dd = new Date(d.d + 'T12:00:00');
        const label = dd.toLocaleDateString(I18N.locale, { day: 'numeric', month: 'numeric' });
        return '<div class="bar" title="' + esc(t('st.day_tip', { d: dd.toLocaleDateString(I18N.locale), h: dur(d.hours), n: d.prints })) + '"><i style="height:' + h + '%"></i>' + (i % 5 === 4 || i === 29 ? '<span>' + label + '</span>' : '') + '</div>';
      }).join('');
      const mats = Object.entries(j.materials || {}).sort((a, b) => b[1] - a[1]);
      const mt = mats.length ? mats.map(([k, g]) => '<div class="srow"><span>' + esc(k) + '</span><b>' + kgOrG(g) + '</b></div>').join('') : '<div class="mut" style="font-size:18px">' + t('st.mat_none') + '</div>';
      body = '<div class="sgrid">' + card('st.week', S.week) + card('st.month', S.month) + card('st.all', S.all) +
        '<div class="scard"><h4>' + t('st.material') + '</h4>' + mt + '<div class="srow" style="margin-top:auto"><span>' + t('st.usage') + '</span><b>' + (j.usage != null ? fmt(j.usage, 1) + ' h' : '–') + '</b></div></div></div>' +
        '<h4 class="mh">' + t('st.per_day') + '</h4><div class="bars">' + bars + '</div>' +
        '<p class="hint-top" style="margin-top:14px">' + esc(t('st.costs_note', { kg: money(j.costs.kg), kwh: money(j.costs.kwh), w: j.costs.watts ? t('st.costs_w', { w: fmt(j.costs.watts) }) : '' })) + '</p>';
    }
    return '<h2>' + t('hist.title') + '</h2>' + tabs + '<div class="hbody">' + body + '</div>';
  }
  async function openHistory() {
    histData = null; P.modal(histHtml()); $('#modal-box').classList.add('wide3');
    bindHist();
    try { histData = await (await fetch('/api/jobs', { cache: 'no-store' })).json(); } catch (e) { histData = { jobs: [], stats: {}, days: [], costs: {} }; }
    redrawHist();
  }
  function redrawHist() { const b = $('#modal-body'); if (!b.querySelector('.mtabs2')) return; b.innerHTML = histHtml(); bindHist(); const hb = b.querySelector('.hbody'); if (hb) hb.classList.add('fadein'); if (window.LiquidTheme) LiquidTheme.refresh(); }
  function bindHist() { $('#modal-body').onclick = (e) => { const tb = e.target.closest('[data-ht]'); if (tb && histTab !== tb.dataset.ht) { histTab = tb.dataset.ht; redrawHist(); } }; }
  $('#btn-hist').addEventListener('click', openHistory);

  /* ───────── Maintenance ───────── */
  let mData = null, editId = null;
  const taskName = (tk) => tk.name || (tk.key ? t('mt.' + tk.key) : '') || tk.id || '';
  function mHtml() {
    if (!mData) return '<h2>' + t('mt.title') + '</h2><div class="empty-m">' + t('loading') + '</div>';
    const u = mData.usage;
    const rows = mData.tasks.map((tk) => {
      const used = u == null ? 0 : Math.max(0, u - (tk.last || 0)), p = Math.min(100, used / tk.every * 100);
      if (editId === tk.id) {
        return '<div class="mt edit"><input class="inp" id="me-name" value="' + esc(taskName(tk)) + '"><input class="inp sm" id="me-every" value="' + fmt(tk.every) + '"><span class="mut">h</span>' +
          '<button class="hbtn sm" data-ma="save" data-id="' + tk.id + '">' + t('save') + '</button><button class="hbtn sm red" data-ma="delete" data-id="' + tk.id + '">' + svg(I.trash, 18) + '</button></div>';
      }
      return '<div class="mt' + (tk.due ? ' due' : '') + '"><div class="mi"><b>' + esc(taskName(tk)) + '</b><small>' + t('mt.every', { h: fmt(tk.every) }) +
        (tk.done_at ? ' · ' + t('mt.last', { d: new Date(tk.done_at).toLocaleDateString(I18N.locale) }) : '') + '</small><div class="mb"><i style="width:' + p + '%"></i></div></div>' +
        '<span class="ml">' + (tk.left == null ? '–' : tk.due ? t('mt.due') : t('mt.in', { h: fmt(tk.left, tk.left < 10 ? 1 : 0) })) + '</span>' +
        '<button class="icon-btn ghost sm" data-ma="edit" data-id="' + tk.id + '" title="' + esc(t('mt.edit')) + '">' + svg(I.edit, 20) + '</button>' +
        '<button class="hbtn sm' + (tk.due ? ' green' : '') + '" data-ma="done" data-id="' + tk.id + '">' + svg(I.check, 18) + t('mt.done') + '</button></div>';
    }).join('');
    return '<h2>' + t('mt.title') + '</h2><p class="hint-top">' + t('mt.usage', { h: u == null ? '–' : fmt(u, 1) + ' h' }) + '</p>' +
      '<div class="mlist">' + rows + '</div>' +
      '<div class="mt add"><input class="inp" id="ma-name" placeholder="' + esc(t('mt.new')) + '"><input class="inp sm" id="ma-every" placeholder="100"><span class="mut">h</span><button class="hbtn sm" data-ma="add">' + t('mt.add') + '</button></div>' +
      '<div class="btns" style="margin-top:16px"><button class="hbtn sm" data-ma="reset">' + t('mt.reset') + '</button></div>';
  }
  async function mPost(body) {
    try { mData = await (await fetch('/api/maintenance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json(); } catch (e) { P.toast(t('toast.not_saved'), t('hdr.server_down'), true); }
    if (mData && mData.error) { P.toast(t('toast.not_saved'), P.errText(mData.code, mData.error), true); mData = null; await mLoad(); mDraw(); return; }
    editId = null; mDraw(); P.poll();
  }
  async function mLoad() { try { mData = await (await fetch('/api/maintenance', { cache: 'no-store' })).json(); } catch (e) { mData = { tasks: [], usage: null }; } }
  function mDraw() { $('#modal-body').innerHTML = mHtml(); }
  async function openMaint() {
    mData = null; editId = null;
    P.modal(mHtml()); $('#modal-box').classList.add('wide2');
    $('#modal-body').onclick = async (e) => {
      const b = e.target.closest('[data-ma]'); if (!b) return;
      const a = b.dataset.ma, id = b.dataset.id;
      if (a === 'edit') { editId = id; mDraw(); return; }
      if (a === 'done') return mPost({ action: 'done', id });
      if (a === 'delete') return mPost({ action: 'delete', id });
      if (a === 'reset') return mPost({ action: 'reset' });
      if (a === 'save') return mPost({ action: 'save', id, task: { name: $('#me-name').value, every: $('#me-every').value.replace(',', '.') } });
      if (a === 'add') return mPost({ action: 'save', task: { name: $('#ma-name').value, every: $('#ma-every').value.replace(',', '.') } });
    };
    await mLoad(); mDraw();
  }
  $('#btn-maint').addEventListener('click', openMaint);

  /* ───────── Screensaver ───────── */
  let lastAct = Date.now(), saverOn = false, saverCam = null, saverWas = '';
  const saver = document.createElement('div');
  saver.id = 'saver'; saver.hidden = true;
  saver.innerHTML = '<div class="sv-media" id="sv-media"></div><div class="sv-fb" id="sv-fb"></div><div class="sv-info"><div class="sv-l"><div class="sv-name" id="sv-name"></div><div class="sv-sub" id="sv-sub"></div></div>' +
    '<div class="sv-p"><b id="sv-p">–</b><small>%</small></div></div><div class="sv-bar"><i id="sv-bar"></i></div><div class="sv-clock" id="sv-clock"></div>';
  $('#stage').appendChild(saver);
  const wake = (e) => {
    lastAct = Date.now();
    if (saverOn) { e.preventDefault(); e.stopPropagation(); hideSaver(); }
    if (nightWoken !== null) nightWoken = Date.now();
  };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => addEventListener(ev, wake, { capture: true, passive: false }));
  addEventListener('pointermove', () => { if (!saverOn) lastAct = Date.now(); }, { passive: true });
  function showSaver() {
    saverOn = true; saver.hidden = false; saver.classList.remove('out'); void saver.offsetWidth; saver.classList.add('in');
    const cfg = P.cfg().camera;
    if (P.camOk()) {
      const key = JSON.stringify(cfg);
      if (!saverCam || saverWas !== key) { if (saverCam) saverCam.destroy(); saverCam = PMCam.mount($('#sv-media'), Object.assign({}, cfg, { fit: 'cover' })); saverWas = key; }
      $('#sv-fb').hidden = true;
    } else {
      $('#sv-fb').hidden = false;
      const img = document.getElementById('cover-img');
      const fb = document.getElementById('cover-fb');
      $('#sv-fb').innerHTML = img && !img.hidden && img.src ? '<img src="' + img.src + '" alt="">' : (fb ? fb.outerHTML.replace('id="cover-fb"', '').replace('id="cf1"', 'id="cf1s"').replace('url(#cf1)', 'url(#cf1s)') : '');
    }
  }
  function hideSaver() {
    saverOn = false; saver.classList.remove('in'); saver.classList.add('out');
    setTimeout(() => { if (!saverOn) { saver.hidden = true; if (saverCam) { saverCam.destroy(); saverCam = null; saverWas = ''; } } }, 400);
  }
  function saverTick() {
    const sc = P.cfg().saver || {}, st = P.s('print_status');
    const printing = st === 'running' || st === 'pause' || st === 'prepare';
    const want = sc.minutes > 0 && (!sc.only_printing || printing) && Date.now() - lastAct > sc.minutes * 60000 && $('#modal').hidden;
    if (want && !saverOn) showSaver();
    if (!want && saverOn && sc.minutes > 0 && sc.only_printing && !printing) hideSaver();
    if (saverOn) {
      const p = P.n('print_progress'), rem = P.n('remaining_time'), end = P.s('end_time');
      $('#sv-name').textContent = (P.jobName() || t('hdr.printer')).replace(/_/g, ' ');
      const sub = [P.lab('print_status', st)];
      if (printing && rem != null) sub.push(t('sv.left', { d: dur(rem) }));
      if (printing && end && !P.bad(end)) sub.push(t('sv.done', { t: hm(new Date(end)) }));
      if (P.n('current_layer') != null && P.n('total_layers')) sub.push(t('sv.layer', { a: fmt(P.n('current_layer')), b: fmt(P.n('total_layers')) }));
      $('#sv-sub').textContent = sub.join(' · ');
      $('#sv-p').textContent = p == null ? '–' : Math.round(st === 'finish' ? 100 : p);
      $('#sv-bar').style.width = (st === 'finish' ? 100 : p || 0) + '%';
      $('#sv-clock').textContent = hm(new Date());
    }
  }
  setInterval(() => saverTick(), 5000);

  /* ───────── Night mode ───────── */
  let nightWoken = null;
  const night = document.createElement('div');
  night.id = 'nightov'; night.hidden = true;
  $('#stage').appendChild(night);
  night.addEventListener('pointerdown', () => { nightWoken = Date.now(); nightTick(); });
  const mins = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim()); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  function nightTick() {
    const nc = P.cfg().night || {};
    const st = P.s('print_status'), printing = st === 'running' || st === 'pause' || st === 'prepare';
    const a = mins(nc.start), b = mins(nc.end), now = new Date(), m = now.getHours() * 60 + now.getMinutes();
    const inWin = a != null && b != null && (a <= b ? m >= a && m < b : m >= a || m < b);
    const woke = nightWoken && Date.now() - nightWoken < 60000;
    if (!woke) nightWoken = null;
    const on = nc.enabled && inWin && !(nc.not_printing && printing) && !woke;
    night.hidden = !on;
    night.className = nc.mode === 'black' ? 'black' : 'dim';
  }
  setInterval(nightTick, 15000);
})();
