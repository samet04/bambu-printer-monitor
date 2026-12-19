/* Printer Monitor – main view */
(function () {
  const $ = (s) => document.querySelector(s);
  const de = document.documentElement;
  const MOB = de.classList.contains('mob');
  const t = (k, v) => I18N.t(k, v);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = (inner, w = 22, sw = 1.7) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  const IC = {
    nozzle: '<path d="M8 3h8v5H8z"/><path d="M9 8l1.5 6h3L15 8"/><path d="M11 14l1 3 1-3"/><path d="M6 21c2-1.4 4-1.4 6 0s4 1.4 6 0"/>',
    bed: '<rect x="3" y="13" width="18" height="4" rx="1"/><path d="M6 17v3M18 17v3"/><path d="M8 10c0-1.5 1-1.5 1-3M12 10c0-1.5 1-1.5 1-3M16 10c0-1.5 1-1.5 1-3"/>',
    chamber: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M12 7.5v6.3"/><circle cx="12" cy="15.5" r="2"/>',
    weight: '<path d="M6.5 8h11l2.5 12H4z"/><path d="M9.5 8a2.5 2.5 0 1 1 5 0"/>',
    speed: '<path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4-5"/>',
    timelapse: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M9 2h6"/>',
    objects: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
    alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5v.01"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16.5 9.5"/>',
    pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
    play: '<path d="M8 5.5v13l10-6.5z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    fan: '<path d="M12 12c0-4 1-8 4-8s2.5 4-4 8z"/><path d="M12 12c4 0 8 1 8 4s-4 2.5-8-4z"/><path d="M12 12c0 4-1 8-4 8s-2.5-4 4-8z"/><path d="M12 12c-4 0-8-1-8-4s4-2.5 8 4z"/>'
  };
  const ST_COL = { running: '#5ee2c4', pause: '#ffd23f', finish: '#7cc4ff', failed: '#ff453a', prepare: '#ff9f1c', slicing: '#ff9f1c', init: '#ff9f1c', idle: '#9aa7bd', offline: '#6b778c' };

  let S = null, labels = {}, prevStatus = null, lastCover = null, histKey = '', toastTimer = null;
  let camTile = null, camCover = null, camModal = null, camKeyT = '', camKeyC = '', camTileOn = false, camOk = false, lastTrays = [];
  let amsUnit = 0, amsPinned = 0;
  const C = () => (S && S.config && S.config.settings) || { camera: { mode: 'off' }, network: {} };
  const v = (k) => (S && S.v && S.v[k]) || null;
  const s = (k) => { const x = v(k); return x ? x.s : null; };
  const bad = (x) => x == null || x === 'unavailable' || x === 'unknown' || x === '' || x === 'None';
  const n = (k) => { const x = parseFloat(s(k)); return isNaN(x) ? null : x; };
  /* Text for a state value: HA's own translation → built-in fallback → prettified raw value */
  const lab = (group, val) => {
    if (bad(val)) return '–';
    return labels[group + '.' + val] || I18N.value(group, val) || String(val).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  };
  const fmt = (x, d = 0) => x == null ? '–' : x.toLocaleString(I18N.locale, { minimumFractionDigits: d, maximumFractionDigits: d }).replace('-', '−');
  const hm = (d) => d.toLocaleTimeString(I18N.locale, { hour: I18N.lang === 'de' ? '2-digit' : 'numeric', minute: '2-digit' });
  /* time as HTML with a small AM/PM suffix (12-hour locales) */
  const hmH = (d) => esc(hm(d)).replace(/\s?([AaPp]\.?\s?[Mm]\.?)$/, '<small>$1</small>');
  const dur = (h) => { if (h == null) return '–'; const m = Math.max(0, Math.round(h * 60)); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
  const durLong = (h) => { const m = Math.max(0, Math.round(h * 60)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); };
  const dayWord = (d) => {
    const a = new Date(); a.setHours(0, 0, 0, 0); const b = new Date(d); b.setHours(0, 0, 0, 0);
    const k = Math.round((b - a) / 864e5);
    return k === 0 ? '' : k === 1 ? t('day.tomorrow') : k === -1 ? t('day.yesterday') : d.toLocaleDateString(I18N.locale, { weekday: 'short' });
  };
  const colorOf = (c) => { if (!c || typeof c !== 'string') return null; const m = c.replace('#', ''); if (m.length === 8 && m.slice(6) === '00') return null; return '#' + m.slice(0, 6); };
  const lum = (hex) => { const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const jobName = () => (!bad(s('subtask_name')) ? s('subtask_name') : !bad(s('gcode_file')) ? s('gcode_file').split('/').pop().replace(/\.gcode(\.3mf)?$/, '') : '');

  /* ───────── Scaling & clock ───────── */
  function fit() { if (!MOB) $('#stage').style.setProperty('--s', Math.min(innerWidth / 1920, innerHeight / 1080)); }
  addEventListener('resize', () => { fit(); if (lastHist) drawChart(lastHist); });
  fit();
  function tick() {
    const d = new Date();
    $('#clock').innerHTML = hmH(d);
    const model = S && S.device && S.device.model ? 'Bambu Lab ' + S.device.model + ' · ' : '';
    $('#date').textContent = model + d.toLocaleDateString(I18N.locale, { weekday: 'long', day: 'numeric', month: 'long' });
  }
  setInterval(tick, 5000);

  /* ───────── Design (Standard / Liquid Glass) ───────── */
  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem('pm-prefs') || '{}') || {}; } catch (e) { prefs = {}; }
  const lvl = { high: 0, mid: 1, low: 2, min: 3 }[new URLSearchParams(location.search).get('perf') || prefs.perf] || 0;
  if (window.LiquidTheme) { LiquidTheme.setLevel(lvl); if (de.classList.contains('liquid')) LiquidTheme.enable(); }

  /* ───────── Current print ───────── */
  function renderJob() {
    const st = s('print_status'), stage = s('stage');
    const running = st === 'running', paused = st === 'pause', active = running || paused || st === 'prepare' || st === 'slicing' || st === 'init';
    const chip = $('#st-chip');
    chip.style.setProperty('--c', ST_COL[st] || '#9aa7bd');
    chip.classList.toggle('live', running);
    $('#st-txt').textContent = s('online') === 'off' ? lab('print_status', 'offline') : lab('print_status', st);

    const name = jobName();
    $('#j-name').textContent = name ? name.replace(/_/g, ' ') : (active ? t('job.default') : t('job.none'));
    $('#j-name').title = name || '';
    let stg = lab('stage', stage);
    if (st === 'finish') stg = t('job.done');
    else if (st === 'failed') stg = t('job.failed');
    else if (!active && (bad(stage) || stage === 'idle')) stg = t('job.ready');
    const dl = n('model_download_percentage');
    if (C().download && dl != null && dl > 0 && dl < 100) stg = t('job.download', { p: Math.round(dl) });
    $('#j-stage').textContent = stg;
    const plate = (s('gcode_file') || '').match(/plate_(\d+)/);
    $('#plate').textContent = plate ? t('job.plate', { n: plate[1] }) : '';
    const meta = [];
    if (!bad(s('print_bed_type')) && s('print_bed_type') !== 'none') meta.push(lab('print_bed_type', s('print_bed_type')));
    if (n('nozzle_diameter') != null) meta.push(t('job.nozzle', { d: fmt(n('nozzle_diameter'), 1) }));
    const tray = v('active_tray');
    if (tray && !bad(tray.s) && tray.s !== 'none' && active) meta.push((tray.a.type ? tray.a.type + ' · ' : '') + tray.s.replace(new RegExp('^' + (tray.a.type || '§') + '\\s*'), '').trim() || tray.s);
    $('#j-meta').textContent = meta.join(' · ') || ' ';

    // progress
    const prog = n('print_progress');
    const shown = st === 'finish' ? 100 : prog;
    $('#p-num').textContent = shown == null ? '–' : Math.round(shown);
    $('#pbar-fill').style.width = (shown || 0) + '%';
    $('#pbar').classList.toggle('live', running);
    const rem = n('remaining_time');
    $('#p-num').parentNode.classList.toggle('k3', shown != null && Math.round(shown) >= 100);
    const end = !bad(s('end_time')) ? new Date(s('end_time')) : null, start = !bad(s('start_time')) ? new Date(s('start_time')) : null;
    const done = (st === 'finish' || st === 'failed') && end && !isNaN(end);
    $('#f-rem-l').textContent = done ? (st === 'failed' ? t('job.aborted') : t('job.ended')) : t('job.remaining');
    $('#f-rem').innerHTML = active && rem != null ? esc(dur(rem)) + '<small>h</small>' : done ? hmH(end) : '–';
    $('#f-rem').title = rem != null ? durLong(rem) : '';
    const has = (d) => d && !isNaN(d) && (active || st === 'finish' || st === 'failed');
    if (done) {
      const dw = dayWord(end);
      $('#f-end').textContent = dw ? (dw === t('day.yesterday') ? dw : t('job.on_day', { d: end.toLocaleDateString(I18N.locale, { weekday: 'long' }) })) : t('job.today');
    } else if (has(end)) {
      const dw = dayWord(end);
      $('#f-end').innerHTML = dw ? t(active ? 'job.finish_day_at' : 'job.ended_day_at', { d: esc(dw), t: hmH(end) }) : t(active ? 'job.finish_at' : 'job.ended_at', { t: hmH(end) });
    } else $('#f-end').innerHTML = active ? '&nbsp;' : esc(t('job.no_print'));
    const cl = n('current_layer'), tl = n('total_layers');
    $('#f-layer').innerHTML = cl != null && tl ? fmt(cl) + '<small>/ ' + fmt(tl) + '</small>' : '–';
    if (has(start)) {
      const dw = dayWord(start);
      $('#f-start').innerHTML = hmH(start);
      $('#f-start-l').textContent = dw ? t('job.started_day', { d: dw }) : t('job.started');
      $('#f-dur').innerHTML = esc(dur((((st === 'finish' || st === 'failed') && end ? end : new Date()) - start) / 36e5)) + '<small>h</small>';
    } else { $('#f-start').textContent = '–'; $('#f-start-l').textContent = t('job.started'); $('#f-dur').textContent = '–'; }

    // layer bar (max. 60 segments)
    const segs = tl ? Math.min(60, tl) : 0;
    let lb = '';
    for (let i = 0; i < segs; i++) {
      const a = (i + 1) / segs * tl, ok = cl != null && a <= cl, cur = cl != null && !ok && a - tl / segs < cl;
      lb += '<i class="' + (ok ? 'd' : cur ? 'c' : '') + '"></i>';
    }
    if ($('#lbar')._h !== lb) { $('#lbar')._h = lb; $('#lbar').innerHTML = lb; }
    $('#lbar').hidden = !segs;

    // key figures
    const chips = [];
    const chipH = (ic, val, sub) => '<div class="chip">' + svg(IC[ic], 22) + '<b>' + val + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
    if (n('print_weight') != null && n('print_weight') > 0) chips.push(chipH('weight', fmt(n('print_weight'), n('print_weight') < 100 ? 1 : 0) + ' g', n('print_length') ? fmt(n('print_length'), 1) + ' m' : t('job.filament')));
    if (!bad(s('speed_profile'))) chips.push(chipH('speed', esc(lab('speed_profile', s('speed_profile'))), t('job.speed')));
    if (n('printable_objects')) chips.push(chipH('objects', fmt(n('printable_objects')), n('skipped_objects') ? t('job.skipped', { n: fmt(n('skipped_objects')) }) : t('job.objects')));
    if (s('print_error') === 'on') chips.unshift('<div class="chip" style="border-color:rgba(255,69,58,.6);background:rgba(255,69,58,.16)">' + svg(IC.alert, 22) + '<b>' + t('job.error') + '</b></div>');
    if (window.PMX && PMX.chips) chips.push(PMX.chips(active, st));
    const ch = chips.join('');
    if ($('#chips')._h !== ch) { $('#chips')._h = ch; $('#chips').innerHTML = ch; }

    // controls (only if the integration offers the buttons)
    const ctl = [];
    if (S.config.control) {
      if (running && v('pause')) ctl.push('<button class="hbtn" data-act="pause">' + svg(IC.pause, 20) + t('job.pause') + '</button>');
      if (paused && v('resume')) ctl.push('<button class="hbtn" data-act="resume">' + svg(IC.play, 20) + t('job.resume') + '</button>');
      if ((running || paused) && v('stop')) ctl.push('<button class="hbtn red" data-act="stop">' + svg(IC.stop, 20) + t('job.stop') + '</button>');
    }
    const ct = ctl.join('');
    if ($('#j-ctl')._h !== ct) { $('#j-ctl')._h = ct; $('#j-ctl').innerHTML = ct; }

    // cover image of the model
    const cov = v('cover_image');
    const key = cov && !bad(cov.s) && !S.demo ? cov.s : null;
    if (key !== lastCover) {
      lastCover = key;
      const img = $('#cover-img');
      if (key) { img.onload = () => { img.hidden = false; $('#cover-fb').style.display = 'none'; }; img.onerror = () => { img.hidden = true; $('#cover-fb').style.display = ''; }; img.src = '/api/cover?v=' + encodeURIComponent(key); }
      else { img.hidden = true; $('#cover-fb').style.display = ''; }
    }

    // notice when the status changes
    if (prevStatus && prevStatus !== st && C().toast) {
      const nm = (name || t('job.default')).replace(/_/g, ' ');
      if ((prevStatus === 'running' || prevStatus === 'pause') && st === 'finish') toast(t('toast.done'), t('toast.done_txt', { n: nm }), false);
      if (st === 'failed') toast(t('toast.failed'), nm, true);
      histKey = '';   // reload the temperature history
    }
    prevStatus = st;
  }

  /* ───────── Temperatures ───────── */
  /* Single-nozzle printers report nozzle_temp; dual-nozzle printers (H2D) may report left/right values as well. */
  function tempRows() {
    const keys = Object.keys((S && S.v) || {});
    const side = (k) => (/left/.test(k) ? 'l' : /right/.test(k) ? 'r' : '');
    const noz = keys.filter((k) => /nozzle/.test(k) && /temp/.test(k) && !/target|diameter|type/.test(k));
    const sided = noz.filter(side);
    const use = sided.length >= 2 ? sided.sort() : (v('nozzle_temp') ? ['nozzle_temp'] : noz.slice(0, 1));
    const rows = use.map((k) => {
      const sd = side(k);
      const tk = keys.find((x) => /target/.test(x) && /nozzle/.test(x) && side(x) === sd);
      return ['nozzle', sd === 'l' ? t('temp.nozzle_l') : sd === 'r' ? t('temp.nozzle_r') : t('temp.nozzle'), k, tk || null, 320, '--noz'];
    });
    rows.push(['bed', t('temp.bed'), 'bed_temp', 'target_bed_temp', 120, '--bed']);
    rows.push(['chamber', t('temp.chamber'), 'chamber_temp', v('target_chamber_temp') ? 'target_chamber_temp' : null, 65, '--cha']);
    return rows.filter((r) => v(r[2]));
  }
  function renderTemps() {
    const html = tempRows().map(([ic, lb, k, tk, max, c]) => {
      const cur = n(k), tgt = tk ? n(tk) : null, heat = tgt && cur != null && tgt - cur > 3;
      const sub = tk ? (tgt ? t(heat ? 'temp.heating' : 'temp.target', { t: fmt(tgt) }) : t('temp.off')) : t('temp.inside');
      return '<div class="tr' + (heat ? ' heat' : '') + '" style="--c:var(' + c + ')"><div class="ic">' + svg(IC[ic], 26) + '</div><div class="lb">' + esc(lb) + '</div>' +
        '<div class="val"><b>' + fmt(cur) + '°</b><small>' + sub + '</small></div>' +
        '<div class="bar"><i style="width:' + Math.min(100, Math.max(0, (cur || 0) / max * 100)) + '%"></i>' + (tgt ? '<em style="left:' + Math.min(100, tgt / max * 100) + '%"></em>' : '') + '</div></div>';
    }).join('');
    if ($('#trows')._h !== html) { $('#trows')._h = html; $('#trows').innerHTML = html; }
  }

  let lastHist = null;
  async function loadHistory() {
    $('#chart').hidden = !C().chart;
    if (!C().chart) { $('#t-range').textContent = ''; return; }
    const st = s('print_status'), start = !bad(s('start_time')) ? new Date(s('start_time')) : null;
    let h = 3;
    if ((st === 'running' || st === 'pause' || st === 'prepare') && start && !isNaN(start)) h = Math.min(12, Math.max(1, (Date.now() - start) / 36e5 + 0.25));
    h = Math.round(h * 4) / 4;
    const key = h + '|' + Math.floor(Date.now() / 60000) + '|' + I18N.lang;
    if (key === histKey) return;
    histKey = key;
    try {
      const j = await (await fetch('/api/history?h=' + h, { cache: 'no-store' })).json();
      lastHist = j; drawChart(j);
      $('#t-range').textContent = (st === 'running' || st === 'pause') && start ? t('temp.since', { t: hm(start) }) : t('temp.last', { h: fmt(j.hours, j.hours % 1 ? 1 : 0) });
    } catch (e) { /* keep the last chart */ }
  }
  function drawChart(j) {
    const box = $('#chart'), W = box.offsetWidth, H = box.offsetHeight;
    if (W < 50 || H < 40) return;
    const ser = [['nozzle_temp', 'var(--noz)'], ['bed_temp', 'var(--bed)'], ['chamber_temp', 'var(--cha)']].filter((x) => (j.series[x[0]] || []).length > 1);
    if (!ser.length) { box.innerHTML = '<div class="none">' + esc(t('temp.nodata')) + '</div>'; return; }
    const t1 = Date.now(), t0 = t1 - j.hours * 36e5, pl = 44, pr = 6, pt = 8, pb = 26;
    let hi = 0;
    ser.forEach(([k]) => j.series[k].forEach((p) => { if (p[1] > hi) hi = p[1]; }));
    hi = Math.max(60, Math.ceil(hi / 50) * 50);
    const x = (tm) => pl + (tm - t0) / (t1 - t0) * (W - pl - pr), y = (val) => pt + (1 - val / hi) * (H - pt - pb);
    let g = '';
    const step = H < 150 ? hi : hi > 200 ? 100 : 50;
    for (let q = 0; q <= hi; q += step) g += '<line class="gl" x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y(q) + '" y2="' + y(q) + '"/><text class="ax" x="' + (pl - 10) + '" y="' + (y(q) + 5) + '" text-anchor="end">' + q + '°</text>';
    [0, 0.5, 1].forEach((f) => { const tm = t0 + f * (t1 - t0); g += '<text class="ax" x="' + x(tm) + '" y="' + (H - 4) + '" text-anchor="' + (f === 0 ? 'start' : f === 1 ? 'end' : 'middle') + '">' + (f === 1 ? esc(t('temp.now')) : hm(new Date(tm))) + '</text>'; });
    let lines = '';
    ser.forEach(([k, col], i) => {
      // step function (HA only reports changes), extended up to "now"
      const pts = j.series[k].map((p) => [Math.max(t0, new Date(p[0]).getTime()), p[1]]).filter((p) => !isNaN(p[0])).sort((a, b) => a[0] - b[0]);
      const cur = n(k); if (cur != null) pts.push([t1, cur]); else pts.push([t1, pts[pts.length - 1][1]]);
      let d = '';
      pts.forEach((p, idx) => { const X = x(p[0]).toFixed(1), Y = y(p[1]).toFixed(1); d += idx ? ' H' + X + ' V' + Y : 'M' + X + ',' + Y; });
      const area = d + ' V' + y(0).toFixed(1) + ' H' + x(pts[0][0]).toFixed(1) + 'Z';
      lines += '<path d="' + area + '" fill="' + col + '" opacity="' + (i === 0 ? .10 : .06) + '"/><path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2.6" stroke-linejoin="round"/>';
      lines += '<circle cx="' + x(t1) + '" cy="' + y(pts[pts.length - 1][1]) + '" r="5" fill="' + col + '"/>';
    });
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' + g + lines + '</svg>';
  }

  /* ───────── Fans ───────── */
  function renderFans() {
    const fans = [['cooling_fan_speed', 'fan.cooling'], ['aux_fan_speed', 'fan.aux'], ['chamber_fan_speed', 'fan.chamber'], ['heatbreak_fan_speed', 'fan.heatbreak'], ['secondary_aux_fan_speed', 'fan.aux2']].filter((f) => v(f[0]));
    const R = 42, CIRC = 2 * Math.PI * R;
    const html = fans.map(([k, lk]) => {
      const p = Math.max(0, Math.min(100, n(k) || 0)), off = p <= 0;
      const sp = off ? 0 : (3.2 - p / 100 * 2.7).toFixed(2);
      return '<div class="fan' + (off ? ' off' : '') + '"><div class="rg"><svg class="r" viewBox="0 0 96 96"><circle cx="48" cy="48" r="' + R + '" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="7"/>' +
        '<circle cx="48" cy="48" r="' + R + '" fill="none" stroke="var(--blue)" stroke-width="7" stroke-linecap="round" stroke-dasharray="' + (CIRC * p / 100).toFixed(1) + ' ' + CIRC.toFixed(1) + '" style="transition:stroke-dasharray 1s"/></svg>' +
        '<div class="fi' + (off ? ' off' : '') + '" style="--sp:' + sp + 's">' + svg(IC.fan, 52, 1.4).replace('width="52" height="52"', 'width="100%" height="100%"') + '</div>' +
        '<b>' + fmt(p) + '<small>%</small></b></div><div class="lb">' + esc(t(lk)) + '</div></div>';
    }).join('');
    const grid = $('#fgrid');
    if (grid._h !== html) { grid._h = html; grid.innerHTML = html; }
    $('#fans').hidden = !fans.length || !C().fans || camTileOn;
    const fm = $('#fmini');
    fm.hidden = !(camTileOn && C().fans && fans.length);
    if (!fm.hidden) {
      const mh = fans.map(([k, lk]) => '<span class="fm' + ((n(k) || 0) <= 0 ? ' off' : '') + '">' + svg(IC.fan, 18, 1.6) + esc(t(lk === 'fan.cooling' ? 'fan.cooling_s' : lk)) + ' <b>' + fmt(n(k) || 0) + ' %</b></span>').join('');
      if (fm._h !== mh) { fm._h = mh; fm.innerHTML = mh; }
    }
    $('#duct').textContent = !bad(s('airduct_mode')) ? t('fan.duct', { m: lab('airduct_mode', s('airduct_mode')) }) : '';
  }

  /* ───────── AMS ───────── */
  function spool(col, empty) {
    const c = col || '#555';
    return '<svg class="spool" viewBox="0 0 84 84"><g class="rim"><circle cx="42" cy="42" r="39" fill="' + (empty ? 'none' : c) + '" stroke="rgba(255,255,255,' + (empty ? '.35' : '.25') + ')" stroke-width="' + (empty ? 2 : 1.5) + '" ' + (empty ? 'stroke-dasharray="5 5"' : '') + '/>' +
      (empty ? '' : '<circle cx="42" cy="42" r="30" fill="none" stroke="rgba(0,0,0,.14)" stroke-width="1"/><circle cx="42" cy="42" r="22" fill="none" stroke="rgba(0,0,0,.12)" stroke-width="1"/>' +
        '<path d="M14 26a32 32 0 0 1 22-14" stroke="rgba(255,255,255,.5)" stroke-width="3" stroke-linecap="round" fill="none"/>') +
      '<circle cx="42" cy="42" r="13" fill="#0e1830" stroke="rgba(255,255,255,.35)" stroke-width="1.5"/><circle cx="42" cy="42" r="4" fill="rgba(255,255,255,.4)"/>' +
      '<g fill="rgba(255,255,255,.25)"><circle cx="42" cy="34" r="1.6"/><circle cx="49" cy="46" r="1.6"/><circle cx="35" cy="46" r="1.6"/></g></g></svg>';
  }
  const unitLetter = (ui) => 'ABCDEFGH'[ui] || String(ui + 1);
  /* Several AMS units: one unit is shown at a time. It follows the unit with the active slot;
     tapping a unit tab keeps that unit for one minute. */
  function renderAms() {
    const units = (S.ams || []);
    $('#ams').hidden = !units.length;
    if (!units.length) return null;
    const weights = (v('print_weight') || { a: {} }).a || {};
    let activeCol = null, activeUnit = -1;
    units.forEach((un, ui) => (un.trays || []).forEach((tr) => { const a = (tr && tr.a) || {}; if (a.active) { activeUnit = ui; if (colorOf(a.color)) activeCol = colorOf(a.color); } }));
    if (Date.now() > amsPinned && activeUnit >= 0) amsUnit = activeUnit;
    if (amsUnit >= units.length) amsUnit = 0;
    const u = units[amsUnit];
    $('#ams-title').innerHTML = units.length > 1
      ? units.map((un, ui) => '<button class="utab' + (ui === amsUnit ? ' act' : '') + '" data-unit="' + ui + '">' + esc(un.model || 'AMS') + ' ' + unitLetter(ui) + '</button>').join('')
      : esc(u.model || 'AMS');

    let html = '';
    lastTrays = [];
    (u.trays || []).forEach((tr, i) => {
      if (!tr) return;
      const ui = amsUnit;
      lastTrays.push({ t: tr, ui, i, unit: u });
      const a = tr.a || {}, col = colorOf(a.color), empty = a.empty || !col, slot = a.slot || i + 1;
      const act = !!a.active;
      const rem = typeof a.remain === 'number' && a.remain >= 0 && a.remain_enabled !== false ? a.remain : null;
      const used = weights['AMS ' + (ui + 1) + ' Tray ' + slot];
      const type = empty ? t('ams.empty') : (a.type && a.type !== '?' ? a.type : '–');
      const tyw = (a.type || '').replace(/[^\w-]/g, '');
      const nm = empty ? '' : ((tyw ? (a.name || tr.s || '').replace(new RegExp('\\b' + tyw + '\\b', 'i'), '') : (a.name || tr.s || '')).replace(/\s+/g, ' ').trim() || a.name || '');
      const lowF = rem != null && C().warn && C().warn.filament && rem <= C().warn.filament && !empty;
      html += '<div class="slot' + (act ? ' act' : '') + (empty ? ' empty' : '') + (lowF ? ' low' : '') + (C().ams_details ? ' tap' : '') + '" data-ti="' + (lastTrays.length - 1) + '" style="--c:' + (col || '#888') + '" title="' + esc(a.name || '') + '">' +
        '<span class="sn">' + unitLetter(ui) + slot + '</span>' + (act ? '<span class="badge">' + t('ams.active') + '</span>' : '') + spool(col, empty) +
        '<div class="ty">' + esc(type) + '</div><div class="nm">' + esc(nm || ' ') + '</div>' +
        (rem != null ? '<div class="rm"><i style="width:' + rem + '%"></i></div><div class="rt">' + t(lowF ? 'ams.low' : 'ams.left', { p: rem }) + '</div>'
          : '<div class="rt">' + (used ? t('ams.used', { g: fmt(used, used < 10 ? 1 : 0) }) : ' ') + '</div>') + '</div>';
    });
    const sl = $('#slots');
    sl.classList.toggle('few', (u.trays || []).length < 4);
    if (sl._h !== html) { sl._h = html; sl.innerHTML = html; }

    const V = (k) => (u.v && u.v[k]) || null, VS = (k) => (V(k) ? V(k).s : null), VN = (k) => { const x = parseFloat(VS(k)); return isNaN(x) ? null : x; };
    const env = [];
    const hum = VN('humidity'), hix = VN('humidity_index');
    if (hum != null || hix != null) {
      const hc = hum == null ? '#5ee2c4' : hum < 25 ? '#5ee2c4' : hum < 40 ? '#ffd23f' : '#ff9f1c';
      env.push('<div class="env" style="--c:' + hc + '"><b>' + (hum != null ? fmt(hum) + '<small>%</small>' : esc(t('ams.level', { n: fmt(hix) }))) + '</b><span>' + t('ams.humidity') + '</span>' +
        (hix != null ? '<div class="dots" title="' + esc(t('ams.hum_idx', { n: hix })) + '">' + [1, 2, 3, 4, 5].map((q) => '<i class="' + (q <= hix ? 'on' : '') + '"></i>').join('') + '</div>' : '') + '</div>');
    }
    if (VN('ams_temp') != null) env.push('<div class="env"><b>' + fmt(VN('ams_temp'), 1) + '<small>°C</small></b><span>' + t('ams.temp') + '</span></div>');
    if (V('drying')) {
      const dr = VS('drying') === 'on', rt = VN('remaining_drying_time');
      env.push('<div class="env" style="' + (dr ? 'background:rgba(255,159,28,.16)' : '') + '"><b>' + (dr ? dur(rt) + '<small>h</small>' : t('ams.off')) + '</b><span>' + t('ams.drying') + (dr && VN('drying_temperature') != null ? ' · ' + fmt(VN('drying_temperature')) + '°' : '') + '</span></div>');
    }
    if (V('drying') && VS('drying') === 'on' && C().drying) {
      const parts = [];
      if (!bad(VS('drying_filament'))) parts.push(VS('drying_filament'));
      if (VN('drying_temperature') != null) parts.push(fmt(VN('drying_temperature')) + ' °C');
      if (VN('drying_duration') != null) parts.push(t('ams.dry_dur', { d: dur(VN('drying_duration')) }));
      if (VN('remaining_drying_time') != null) parts.push(t('ams.dry_left', { d: dur(VN('remaining_drying_time')) }));
      env.push('<div class="env dry" style="grid-column:1/-1"><b style="font-size:22px;font-weight:500">' + esc(parts.join(' · ') || t('ams.drying_running')) + '</b><span>' + t('ams.drying') + '</span></div>');
    }
    const ext = S.external;
    if (ext && ext.a && !ext.a.empty && colorOf(ext.a.color)) {
      if (ext.a.active) activeCol = colorOf(ext.a.color);
      env.push('<div class="env" style="grid-column:1/-1;flex-direction:row;align-items:center;gap:12px"><i style="width:22px;height:22px;border-radius:50%;background:' + colorOf(ext.a.color) + ';flex:none"></i><b style="font-size:21px;font-weight:500">' + esc(ext.a.type || '') + ' ' + esc(ext.a.name || '') + '</b><span style="margin-left:auto">' + t(ext.a.active ? 'ams.ext_active' : 'ams.external') + '</span></div>');
    }
    const eh = env.join('');
    if ($('#ams-env')._h !== eh) { $('#ams-env')._h = eh; $('#ams-env').innerHTML = eh; }
    const wetT = C().warn && C().warn.humidity, wet = wetT && hum != null && hum >= wetT;
    $('#ams-mini').textContent = wet ? t('ams.dry_rec') : VS('active_ams') === 'on' ? t('ams.in_use') : '';
    $('#ams-mini').classList.toggle('warnc', !!wet);
    return activeCol;
  }
  $('#ams-title').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unit]'); if (!b) return;
    amsUnit = +b.dataset.unit; amsPinned = Date.now() + 60000; $('#slots')._h = ''; render();
  });

  /* ───────── Printer & messages ───────── */
  function hmsList() {
    const h = v('hms_errors'); if (!h || h.s !== 'on') return [];
    const a = h.a || {}, cnt = +a.Count || 0, out = [];
    for (let i = 1; i <= Math.max(cnt, 1); i++) if (a[i + '-Error']) out.push({ text: a[i + '-Error'], code: a[i + '-Code'] || '', sev: a[i + '-Severity'] || '', wiki: a[i + '-Wiki'] || '' });
    return out;
  }
  function renderDev() {
    const msgs = hmsList();
    const sevBad = (m) => /fatal|serious/i.test(m.sev);
    const hl = msgs.slice(0, 2).map((m) => '<div class="hnote' + (sevBad(m) ? ' bad' : '') + '">' + svg(IC.alert, 24) + '<div>' + esc(m.text) + '<small>' + esc(m.code.replace(/^HMS_/, 'HMS ')) + '</small></div></div>').join('');
    if ($('#hms-list')._h !== hl) { $('#hms-list')._h = hl; $('#hms-list').innerHTML = hl; }
    const pill = $('#hms');
    pill.hidden = !msgs.length;
    if (msgs.length) { pill.dataset.l = msgs.some(sevBad) ? 'bad' : 'warn'; $('#hms-txt').textContent = msgs.length === 1 ? msgs[0].text : t('hdr.hms_n', { n: msgs.length }); }

    const items = [];
    const it = (label, val, dot) => items.push('<div class="kvi"><span>' + (dot !== undefined ? '<i class="' + dot + '"></i>' : '') + esc(label) + '</span><b title="' + esc(val) + '">' + esc(val) + '</b></div>');
    const on = s('online');
    if (on) it(t('dev.conn'), on === 'on' ? t('dev.online') + (!bad(s('mqtt_mode')) ? ' · ' + (I18N.value('mqtt_mode', s('mqtt_mode')) || lab('mqtt_mode', s('mqtt_mode'))) : '') : t('dev.offline'), on === 'on' ? 'ok' : 'bad');
    if (s('door_open')) it(t('dev.door'), s('door_open') === 'on' ? t('dev.open') : t('dev.closed'), s('door_open') === 'on' ? 'wr' : 'ok');
    if (n('nozzle_diameter') != null) it(t('dev.nozzle'), fmt(n('nozzle_diameter'), 1) + ' mm' + (!bad(s('nozzle_type')) ? ' · ' + (I18N.value('nozzle_short', s('nozzle_type')) || lab('nozzle_type', s('nozzle_type'))) : ''));
    if (!bad(s('print_bed_type'))) it(t('dev.plate'), I18N.value('bed_short', s('print_bed_type')) || lab('print_bed_type', s('print_bed_type')));
    const wifi = n('wifi_signal');
    if (wifi != null) it(t('dev.wifi'), fmt(wifi) + ' dBm', wifi > -60 ? 'ok' : wifi > -75 ? 'wr' : 'bad');
    if (n('total_usage_hours') != null) it(t('dev.usage'), t('dev.hours', { h: fmt(n('total_usage_hours'), 1) }));
    const fwNew = s('firmware_update') === 'on';
    if (fwNew && msgs.length) items.splice(items.length - 1, 1);   // make room: firmware notice instead of operating time
    if (s('firmware_update') && (fwNew || !msgs.length)) it(t('dev.fw'), fwNew ? t('dev.fw_new') : (S.device && S.device.sw ? S.device.sw : t('dev.fw_ok')), fwNew ? 'wr' : 'ok');
    if (msgs.length) { /* with a message there is only room for 6 fields */ }
    else if (s('extruder_filament_state')) it(t('dev.filament'), s('extruder_filament_state') === 'on' ? t('dev.fil_in') : t('dev.fil_out'), s('extruder_filament_state') === 'on' ? 'ok' : '');
    else if (!bad(s('sdcard_status'))) it(t('dev.sd'), lab('sdcard_status', s('sdcard_status')));
    const nw = C().network || {};
    if (nw.enabled && S.x) {
      const sw = S.x[nw.switch], tr = S.x[nw.tracker];
      if (sw || tr) {
        items.splice(5, 1);
        const net = sw ? (sw.s === 'on' ? t('dev.allowed') : sw.s === 'off' ? t('dev.blocked') : '–') : (tr && tr.s === 'home' ? t('dev.in_net') : t('dev.not_net'));
        it(t('dev.net'), net + (tr && tr.a && tr.a.connection_type ? ' · ' + tr.a.connection_type : ''), sw ? (sw.s === 'on' ? 'ok' : 'wr') : (tr && tr.s === 'home' ? 'ok' : 'bad'));
      }
    }
    $('#btn-more').hidden = !C().tech;
    const kh = items.slice(0, msgs.length ? 6 : 8).join('');
    if ($('#kv')._h !== kh) { $('#kv')._h = kh; $('#kv').innerHTML = kh; }
    $('#dev-mini').textContent = !bad(s('ip_address')) ? s('ip_address') : '';
  }

  /* ───────── Header ───────── */
  const errText = (code, fallback) => (code ? t('err.' + code) : '') || fallback || '';
  function renderHead() {
    const ttl = (S.config && S.config.title) || (!bad(s('printer_name')) ? s('printer_name') : '') || (S.device && S.device.model ? 'Bambu Lab ' + S.device.model : t('hdr.printer'));
    $('#title').textContent = ttl;
    document.title = ttl + ' · ' + t('app');
    const off = $('#offline');
    const err = S.error ? errText(S.error_code, S.error) : '';
    if (!S.connected) { off.hidden = false; $('#off-txt').textContent = t('hdr.ha', { e: err || t('hdr.no_conn_ha') }); }
    else if (err) { off.hidden = false; $('#off-txt').textContent = err; }
    else if (s('online') === 'off') { off.hidden = false; $('#off-txt').textContent = t('hdr.offline'); }
    else off.hidden = true;
    $('#stage').classList.toggle('dim', !S.connected || s('online') === 'off');
    const light = v('chamber_light');
    $('#btn-light').hidden = !(light && S.config.control && !bad(light.s));
    $('#btn-light').classList.toggle('on', light && light.s === 'on');
    $('#btn-cam').hidden = !camOk || camTileOn;   // the tile already has its own "large" button
    const home = S.config && S.config.home;
    $('#btn-home').hidden = !home;
    if (home && $('#btn-home').getAttribute('href') !== home) $('#btn-home').setAttribute('href', home);
    $('#credits').textContent = S.demo ? t('credits.demo') : t('credits');
  }

  function render() {
    if (I18N.setFromSetting(C().language)) { histKey = ''; }
    labels = (S.labels && (S.labels[I18N.lang] || S.labels.en)) || {};
    renderCam(); renderHead(); renderJob(); renderTemps(); renderFans();
    const col = renderAms();
    let fil = col || colorOf((v('active_tray') || { a: {} }).a.color) || '#7cc4ff';
    if (lum(fil) < 0.18) fil = '#7c8cff';
    $('#stage').style.setProperty('--fil', fil);
    renderDev(); tick(); loadHistory();
    hooks.forEach((fn) => { try { fn(S); } catch (e) { console.error(e); } });
  }
  const hooks = [];

  /* ───────── Polling ───────── */
  let failCount = 0;
  async function poll() {
    try {
      const r = await fetch('/api/state', { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      S = await r.json(); failCount = 0;
      render();
      if (!de.classList.contains('ready')) { de.classList.add('ready'); setTimeout(() => drawChart(lastHist || { series: {}, hours: 3 }), 900); }
    } catch (e) {
      console.error('Printer Monitor:', e);
      if (++failCount > 2) { $('#offline').hidden = false; $('#off-txt').textContent = t('hdr.server_down'); }
    }
  }
  poll(); setInterval(poll, 2000);

  /* ───────── Actions ───────── */
  async function control(action) {
    try {
      const r = await fetch('/api/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
      const j = await r.json();
      if (!r.ok) toast(t('toast.action_fail'), errText(j.code, j.error) || t('toast.error', { n: r.status }), true);
      setTimeout(poll, 400);
    } catch (e) { toast(t('toast.action_fail'), t('hdr.server_down'), true); }
  }
  $('#btn-light').addEventListener('click', () => { $('#btn-light').classList.toggle('on'); control('light'); });
  $('#j-ctl').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'stop') {
      modal('<h2>' + t('job.stop_q') + '</h2><p>' + t('job.stop_txt') + '</p><div class="btns"><button class="hbtn" data-m="no">' + t('job.keep') + '</button><button class="hbtn red" data-m="yes">' + t('job.stop') + '</button></div>');
      $('#modal-body').onclick = (ev) => { const m = ev.target.closest('[data-m]'); if (!m) return; closeModal(); if (m.dataset.m === 'yes') control('stop'); };
    } else control(act);
  });

  /* ───────── Dialogs ───────── */
  /* Subtle animation: fade in and slide up slightly; reversed when closing */
  let closeTimer = null;
  function modal(html) {
    if (camModal) { camModal.destroy(); camModal = null; }
    const m = $('#modal'), body = $('#modal-body');
    clearTimeout(closeTimer); m.classList.remove('closing');
    const wasOpen = !m.hidden;
    $('#modal-box').classList.remove('wide', 'wide2', 'wide3', 'camm');
    body.onclick = null; body.innerHTML = html; m.hidden = false;
    const cls = wasOpen ? 'swap' : 'anim-in', el = wasOpen ? body : m;
    el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 450);
  }
  function closeModal() {
    const m = $('#modal');
    if (m.hidden || m.classList.contains('closing')) return;
    if (camModal) { camModal.destroy(); camModal = null; }
    m.classList.remove('anim-in'); m.classList.add('closing');
    closeTimer = setTimeout(() => {
      m.hidden = true; m.classList.remove('closing');
      $('#modal-box').classList.remove('wide', 'wide2', 'wide3', 'camm'); $('#modal-body').innerHTML = ''; $('#modal-body').onclick = null;
    }, 200);
  }

  $('#modal-x').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  function bigCam() {
    if (!camOk) return;
    const cov = v('cover_image');
    const inset = cov && !bad(cov.s) && !S.demo ? '<div class="cam-target" title="' + esc(t('cam.target_t')) + '"><img src="/api/cover?v=' + encodeURIComponent(cov.s) + '" alt=""><span>' + t('cam.target') + '</span></div>' : '';
    modal('<h2>' + t('cam.title') + '</h2><div class="camwrap"><div class="camview big" id="cam-modal"></div>' + inset + '</div>');
    $('#modal-box').classList.add('camm');
    camModal = PMCam.mount($('#cam-modal'), Object.assign({}, C().camera, { fit: 'contain' }));
  }
  $('#btn-cam').addEventListener('click', bigCam);
  // optional link back to another dashboard: fade out, then navigate
  $('#btn-home').addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault();
    const url = $('#btn-home').href;
    de.classList.add('leaving');
    setTimeout(() => { location.href = url; }, 280);
  });
  addEventListener('pageshow', (e) => { if (e.persisted) de.classList.remove('leaving'); });
  $('#cam-big').addEventListener('click', bigCam);
  $('#cover-cam').addEventListener('click', (e) => { e.stopPropagation(); bigCam(); });

  /* Mount / unmount the camera tile or the camera in place of the cover image */
  function renderCam() {
    const cfg = C().camera || { mode: 'off' };
    const ent = v('camera');
    camOk = cfg.mode !== 'off' && (cfg.mode === 'go2rtc' || cfg.mode === 'direct' || (!S.demo && ent && !bad(ent.s)));
    const key = JSON.stringify(cfg) + I18N.lang;
    camTileOn = camOk && cfg.place === 'tile';
    const coverOn = camOk && cfg.place === 'cover';
    $('#camc').hidden = !camTileOn;
    if (camTileOn && camKeyT !== key) { if (camTile) camTile.destroy(); camTile = PMCam.mount($('#cam-tile'), cfg); camKeyT = key; }
    if (!camTileOn && camTile) { camTile.destroy(); camTile = null; camKeyT = ''; }
    $('#cover-cam').hidden = !coverOn;
    if (coverOn && camKeyC !== key) { if (camCover) camCover.destroy(); camCover = PMCam.mount($('#cover-cam'), cfg); camKeyC = key; }
    if (!coverOn && camCover) { camCover.destroy(); camCover = null; camKeyC = ''; }
  }

  /* Tap an AMS slot → details */
  $('#slots').addEventListener('click', (e) => {
    const el = e.target.closest('.slot'); if (!el || !C().ams_details) return;
    const x = lastTrays[+el.dataset.ti]; if (!x) return;
    const a = x.t.a || {}, col = colorOf(a.color), empty = a.empty || !col, slot = a.slot || x.i + 1, nm = unitLetter(x.ui) + slot;
    const w = ((v('print_weight') || {}).a || {})['AMS ' + (x.ui + 1) + ' Tray ' + slot], len = ((v('print_length') || {}).a || {})['AMS ' + (x.ui + 1) + ' Tray ' + slot];
    const rows = [];
    const r = (k, val) => { if (val != null && val !== '' && val !== '–') rows.push('<div class="kvi"><span>' + t(k) + '</span><b>' + esc(val) + '</b></div>'); };
    r('slot.material', empty ? t('ams.empty') : a.type);
    r('slot.name', empty ? '' : a.name);
    r('slot.color', col ? col.toUpperCase() : '');
    r('slot.nozzle', a.nozzle_temp_min && +a.nozzle_temp_max ? a.nozzle_temp_min + '–' + a.nozzle_temp_max + ' °C' : '');
    r('slot.remain', typeof a.remain === 'number' && a.remain >= 0 ? a.remain + ' %' : t('slot.remain_unknown'));
    r('slot.fid', a.filament_id || '');
    r('slot.in_print', w ? fmt(w, 1) + ' g' + (len ? ' · ' + fmt(len, 2) + ' m' : '') : '');
    r('slot.status', a.active ? t('slot.using') : empty ? t('slot.nofil') : t('slot.ready'));
    if (+a.bed_temp) r('slot.bed', a.bed_temp + ' °C');
    if (+a.dry_temp) r('slot.dry', a.dry_temp + ' °C · ' + a.dry_time + ' h');
    modal('<div class="sd-head"><div class="slot sd" style="--c:' + (col || '#888') + '">' + spool(col, empty) + '</div><div><h2>' + t('slot.title', { n: nm }) + '</h2><p>' + esc(x.unit.model || 'AMS') + ' · ' + esc(x.unit.name || '') + '</p></div></div><div class="kv sd-kv">' + rows.join('') + '</div>');
  });

  /* Technical details */
  $('#btn-more').addEventListener('click', () => {
    const rows = [];
    const r = (k, val, dot) => { if (val != null && !bad(val)) rows.push('<div class="kvi"><span>' + (dot !== undefined ? '<i class="' + dot + '"></i>' : '') + t(k) + '</span><b title="' + esc(val) + '">' + esc(val) + '</b></div>'); };
    const yn = (k, on, off) => s(k) == null ? null : s(k) === 'on' ? t(on) : t(off);
    r('det.name', s('printer_name'));
    r('det.model', S.device && S.device.model ? 'Bambu Lab ' + S.device.model : null);
    r('det.serial', s('serial') || (S.device && S.device.serial));
    r('det.ip', s('ip_address'));
    r('dev.fw', S.device && S.device.sw);
    r('det.fw_update', yn('firmware_update', 'det.available', 'det.none'), s('firmware_update') === 'on' ? 'wr' : 'ok');
    r('dev.conn', lab('mqtt_mode', s('mqtt_mode')));
    r('det.mqtt_enc', yn('mqtt_encryption', 'det.enc_fw', 'det.no'));
    r('det.lan', yn('developer_lan_mode', 'det.on', 'det.off'));
    r('det.hybrid', yn('hybrid_mode_blocks_control', 'det.yes', 'det.no'), s('hybrid_mode_blocks_control') === 'on' ? 'wr' : 'ok');
    r('dev.sd', lab('sdcard_status', s('sdcard_status')));
    r('det.camera', yn('camera_switch', 'det.cam_on', 'det.cam_off'));
    r('det.timelapse', yn('timelapse', 'det.tl_on', 'det.off'));
    r('det.filsensor', yn('extruder_filament_state', 'det.fil_in', 'det.fil_none'));
    r('dev.usage', n('total_usage_hours') != null ? t('dev.hours', { h: fmt(n('total_usage_hours'), 1) }) : null);
    r('dev.nozzle', n('nozzle_diameter') != null ? fmt(n('nozzle_diameter'), 1) + ' mm · ' + lab('nozzle_type', s('nozzle_type')) : null);
    r('det.gcode', s('gcode_file'));
    r('det.downloaded', s('gcode_file_downloaded'));
    r('det.download', n('model_download_percentage') != null ? fmt(n('model_download_percentage')) + ' %' : null);
    r('det.job_type', lab('print_type', s('print_type')));
    r('det.objects', n('printable_objects') != null ? fmt(n('printable_objects')) + (n('skipped_objects') ? ' · ' + t('job.skipped', { n: fmt(n('skipped_objects')) }) : '') : null);
    const nw = C().network || {};
    let fr = '';
    if (nw.enabled && S.x) {
      const sw = S.x[nw.switch], tr = S.x[nw.tracker], fa = (tr && tr.a) || {};
      const fx = [];
      const f = (k, val, dot) => { if (val != null && val !== '') fx.push('<div class="kvi"><span>' + (dot !== undefined ? '<i class="' + dot + '"></i>' : '') + t(k) + '</span><b>' + esc(val) + '</b></div>'); };
      if (tr) f('net.on', tr.s === 'home' ? t('det.yes') : t('det.no'), tr.s === 'home' ? 'ok' : 'bad');
      f('net.conn', [fa.connection_type, fa.ssid].filter(Boolean).join(' · '));
      f('net.to', fa.connected_to);
      f('net.mac', fa.mac);
      f('net.host', fa.host_name);
      if (fa.last_time_reachable) f('net.last', new Date(fa.last_time_reachable).toLocaleString(I18N.locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
      if (sw) f('net.inet', sw.s === 'on' ? t('dev.allowed') : t('dev.blocked'), sw.s === 'on' ? 'ok' : 'wr');
      fr = '<h4 class="mh">' + t('net.title') + (sw && nw.control && S.config.control ? '<span class="sp"></span><button class="hbtn sm' + (sw.s === 'on' ? ' red' : '') + '" data-net>' + t(sw.s === 'on' ? 'net.block' : 'net.allow') + '</button>' : '') + '</h4><div class="kv mkv">' + fx.join('') + '</div>';
    }
    modal('<h2>' + t('det.title') + '</h2><div class="kv mkv">' + rows.join('') + '</div>' + fr);
    $('#modal-box').classList.add('wide2');
    $('#modal-body').onclick = (ev) => {
      if (!ev.target.closest('[data-net]')) return;
      const on = (S.x[nw.switch] || {}).s === 'on';
      modal('<h2>' + t(on ? 'net.block_q' : 'net.allow_q') + '</h2><p>' + t(on ? 'net.block_txt' : 'net.allow_txt') + '</p><div class="btns"><button class="hbtn" data-m="no">' + t('cancel') + '</button><button class="hbtn' + (on ? ' red' : '') + '" data-m="yes">' + t(on ? 'net.do_block' : 'net.do_allow') + '</button></div>');
      $('#modal-body').onclick = (e2) => { const m = e2.target.closest('[data-m]'); if (!m) return; closeModal(); if (m.dataset.m === 'yes') control('internet'); };
    };
  });
  $('#hms').addEventListener('click', () => {
    const msgs = hmsList();
    modal('<h2>' + t('dev.msgs') + '</h2>' + msgs.map((m) => '<div class="hnote' + (/fatal|serious/i.test(m.sev) ? ' bad' : '') + '" style="margin-bottom:12px;font-size:24px;max-width:1000px">' + svg(IC.alert, 26) + '<div>' + esc(m.text) +
      '<small>' + esc(m.code) + (m.wiki ? ' · <a href="' + esc(m.wiki) + '" target="_blank" rel="noopener" style="color:#9fd8ff">' + t('dev.wiki') + '</a>' : '') + '</small></div></div>').join(''));
  });

  /* ───────── Notice ───────── */
  function toast(title, text, isBad) {
    const el = $('#toast');
    el.className = 'notice' + (isBad ? ' bad' : '');
    el.innerHTML = '<div class="n-ic">' + svg(isBad ? IC.alert : IC.check, 50, 1.8) + '</div><div class="n-tx"><b>' + esc(title) + '</b><i>' + esc(text) + '</i></div>';
    requestAnimationFrame(() => el.classList.add('on'));
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 60000);
  }
  $('#toast').addEventListener('click', () => $('#toast').classList.remove('on'));
  // shared with settings.js / features.js – and handy in the console: PM.toast('Print finished', 'Test')
  window.PM = { t, toast, modal, closeModal, control, poll, render: () => S && render(), esc, svg, IC, cfg: C, state: () => S, $, v, s, n, bad, fmt, dur, hm, lab, colorOf, errText, jobName,
    onRender: (fn) => hooks.push(fn), camOk: () => camOk, bigCam };
})();
