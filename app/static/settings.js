/* Printer Monitor – settings (gear button or key "S"). Stored on the server, so they apply to every screen.
   Exception: "Design" and "Performance" are stored per device in the browser. */
(function () {
  const { $, esc } = window.PM;
  const t = (k, v) => I18N.t(k, v);
  const de = document.documentElement;
  let tab = 'camera';
  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem('pm-prefs') || '{}') || {}; } catch (e) { prefs = {}; }
  const savePrefs = () => { try { localStorage.setItem('pm-prefs', JSON.stringify(prefs)); } catch (e) { /* private mode */ } };

  const ico = (p) => '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
  const TABS = [
    ['camera', 'set.camera', '<path d="M15 10l5-3v10l-5-3z"/><rect x="3" y="6" width="12" height="12" rx="2.5"/>'],
    ['display', 'set.display', '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>'],
    ['push', 'set.push', '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>'],
    ['costs', 'set.costs', '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>'],
    ['screen', 'set.screen', '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8"/><path d="M15 8.5a3 3 0 1 1-3.5 3.9"/>'],
    ['network', 'set.net', '<path d="M2 8.8a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19" r="1"/>'],
    ['design', 'set.design', '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" opacity=".35"/>']
  ];
  const sw = (key, on) => '<button class="sw" role="switch" aria-checked="' + !!on + '" data-sw="' + key + '"><i></i></button>';
  const seg = (key, val, opts) => '<div class="seg" data-seg="' + key + '">' + opts.map(([v, l]) => '<button type="button" data-v="' + v + '" class="' + (String(val) === String(v) ? 'act' : '') + '">' + l + '</button>').join('') + '</div>';
  const row = (title, sub, ctl, attrs) => '<div class="row"' + (attrs || '') + '><div class="rl"><b>' + title + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>' + ctl + '</div>';
  const inp = (key, val, ph, list, cls) => '<input class="inp' + (cls ? ' ' + cls : '') + '" data-in="' + key + '" value="' + esc(val) + '" placeholder="' + esc(ph || '') + '"' + (list ? ' list="' + list + '"' : '') + ' spellcheck="false" autocomplete="off">';
  const numIn = (key, val, unit) => '<span class="numin">' + inp(key, I18N.lang === 'de' ? String(val).replace('.', ',') : String(val), '', '', 'sm') + '<em>' + unit + '</em></span>';
  const secret = (key, isSet, ph) => '<input class="inp" type="password" data-in="' + key + '" value="" placeholder="' + (isSet ? '••••••••' : esc(ph)) + '" autocomplete="new-password" spellcheck="false">';
  const hid = (on) => (on ? '' : ' hidden');
  let ents = [], notifySvc = [];
  const entList = () => '<datalist id="dl-ents">' + ents.map((e) => '<option value="' + esc(e.id) + '">' + esc((e.n || '') + (e.u ? ' · ' + e.u : '') + ' · ' + e.s) + '</option>').join('') + '</datalist>';
  const entName = (id) => { const e = ents.find((x) => x.id === id); return e ? (e.n || id) + (e.s != null ? ' – ' + t('set.now', { v: e.s + (e.u ? ' ' + e.u : '') }) : '') : (id ? t('set.not_found') : ''); };
  const cur = () => (PM.cfg().costs || {}).currency || 'EUR';

  function page(c) {
    const S = PM.state() || {};
    const cam = c.camera, v = (S.v || {});
    const camEnt = v.camera, camState = camEnt ? camEnt.s : null;
    if (tab === 'camera') {
      const st = !camEnt ? t('set.cam_none') : camState === 'unavailable' ? t('set.cam_unavail') : t('set.cam_state', { s: camState === 'streaming' ? t('set.cam_streaming') : camState });
      return '<h3>' + t('set.camera') + '</h3><p class="hint-top">' + esc(st) + (S.demo ? t('set.cam_demo') : '') + '</p>' +
        row(t('set.source'), t('set.source_sub'),
          seg('camera.mode', cam.mode, [['direct', t('set.src_direct')], ['hls', t('set.src_hls')], ['snapshot', t('set.src_snap')], ['go2rtc', t('set.src_go2rtc')], ['off', t('set.src_off')]])) +
        (cam.mode === 'direct' ? '<div class="sub-h">' + t('set.direct') + '</div>' +
          (S.config && S.config.ffmpeg === false ? '<p class="hint-top" style="color:#ffb35c">' + t('set.ffmpeg_missing') + '</p>' : '') +
          '<p class="hint-top">' + t('set.direct_hint') + '</p>' +
          row(t('set.code'), cam.code_set ? t('set.saved') : t('set.code_none'), secret('camera.code', cam.code_set, t('set.code_ph'))) +
          row(t('set.ip'), t('set.ip_sub') + (v.ip_address && v.ip_address.s ? ' (' + esc(v.ip_address.s) + ')' : ''), inp('camera.ip', cam.ip, v.ip_address ? v.ip_address.s : '192.168.1.50')) +
          '<div class="row"><div class="rl"><b>' + t('set.test') + '</b><small id="cam-test-res">' + t('set.test_sub') + '</small></div><button class="hbtn" id="cam-test">' + t('set.test_btn') + '</button></div>' : '') +
        row(t('set.place'), t('set.place_sub'),
          seg('camera.place', cam.place, [['tile', t('set.pl_tile')], ['cover', t('set.pl_cover')], ['button', t('set.pl_button')]])) +
        row(t('set.fit'), t('set.fit_sub'), seg('camera.fit', cam.fit, [['cover', t('set.fit_cover')], ['contain', t('set.fit_contain')]])) +
        row(t('set.interval'), '', seg('camera.interval', cam.interval, [[1, '1 s'], [2, '2 s'], [5, '5 s'], [10, '10 s']]), hid(cam.mode === 'snapshot')) +
        (cam.mode === 'go2rtc' ? '<div class="sub-h">go2rtc</div>' +
          row(t('set.go2rtc_url'), t('set.go2rtc_url_sub'), inp('camera.go2rtc_url', cam.go2rtc_url, 'http://' + location.hostname + ':1984')) +
          row(t('set.go2rtc_src'), t('set.go2rtc_src_sub'), inp('camera.go2rtc_src', cam.go2rtc_src, 'printer')) : '') +
        (v.camera_switch && S.config && S.config.control ? row(t('set.cam_switch'), t('set.cam_switch_sub'), sw('@camera_switch', v.camera_switch.s === 'on')) : '');
    }
    if (tab === 'display') {
      return '<h3>' + t('set.display') + '</h3><p class="hint-top">' + t('set.disp_hint') + '</p>' +
        row(t('set.lang'), t('set.lang_sub'), seg('language', c.language, [['auto', t('set.lang_auto')], ['en', 'English'], ['de', 'Deutsch']])) +
        row(t('set.fans'), t('set.fans_sub'), sw('fans', c.fans)) +
        row(t('set.chart'), t('set.chart_sub'), sw('chart', c.chart)) +
        row(t('set.download'), t('set.download_sub'), sw('download', c.download)) +
        row(t('set.ams_det'), t('set.ams_det_sub'), sw('ams_details', c.ams_details)) +
        row(t('set.drying'), t('set.drying_sub'), sw('drying', c.drying)) +
        row(t('set.tech'), t('set.tech_sub'), sw('tech', c.tech)) +
        row(t('set.toast'), t('set.toast_sub'), sw('toast', c.toast)) +
        row(t('set.history'), t('set.history_sub'), sw('history', c.history)) +
        row(t('set.maint'), t('set.maint_sub'), sw('maintenance', c.maintenance));
    }
    if (tab === 'push') {
      const nc = c.notify, w = c.warn;
      const svcOpts = '<select class="sel" data-sel="notify.service"><option value="">' + t('set.ha_svc_none') + '</option>' +
        notifySvc.concat(nc.service && notifySvc.indexOf(nc.service) < 0 ? [nc.service] : []).map((x) => '<option' + (x === nc.service ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select>';
      return '<h3>' + t('set.push') + '</h3><p class="hint-top">' + t('set.push_hint') + '</p>' +
        row(t('set.push_on'), t('set.push_on_sub'), sw('notify.enabled', nc.enabled)) +
        row(t('set.ha_svc'), t('set.ha_svc_sub'), svcOpts) +
        '<div class="sub-h">' + t('set.tg') + '</div>' +
        row(t('set.tg_token'), nc.telegram_set ? t('set.saved') : t('set.tg_token_sub'), secret('notify.telegram_token', nc.telegram_set, '123456:ABC…')) +
        row(t('set.tg_chat'), '', inp('notify.telegram_chat', nc.telegram_chat, '123456789')) +
        '<div class="row"><div class="rl"><b>' + t('set.push_test') + '</b><small id="push-res">' + t('set.push_test_sub') + '</small></div><button class="hbtn" id="push-test">' + t('set.push_test_btn') + '</button></div>' +
        '<div class="sub-h">' + t('set.when') + '</div>' +
        row(t('set.n_finish'), '', sw('notify.finish', nc.finish)) +
        row(t('set.n_failed'), '', sw('notify.failed', nc.failed)) +
        row(t('set.n_soon'), t('set.n_soon_sub'), '<span class="rowc">' + numIn('warn.soon', w.soon, 'min') + sw('notify.soon', nc.soon) + '</span>') +
        row(t('set.n_hms'), t('set.n_hms_sub'), sw('notify.hms', nc.hms)) +
        row(t('set.n_fil'), t('set.n_fil_sub'), '<span class="rowc">' + numIn('warn.filament', w.filament, '%') + sw('notify.filament', nc.filament) + '</span>') +
        row(t('set.n_hum'), t('set.n_hum_sub'), '<span class="rowc">' + numIn('warn.humidity', w.humidity, '%') + sw('notify.humidity', nc.humidity) + '</span>') +
        row(t('set.n_maint'), t('set.n_maint_sub'), sw('notify.maintenance', nc.maintenance));
    }
    if (tab === 'costs') {
      const co = c.costs, p = c.power, cu = esc(co.currency || 'EUR');
      return '<h3>' + t('set.costs') + '</h3><p class="hint-top">' + t('set.costs_hint') + '</p>' +
        row(t('set.costs_on'), '', sw('costs.enabled', co.enabled)) +
        row(t('set.currency'), 'ISO 4217 (EUR, USD, GBP, CHF …)', inp('costs.currency', co.currency, 'EUR', '', 'sm')) +
        row(t('set.price_kg'), t('set.price_kg_sub'), numIn('costs.kg', co.kg, cu + '/kg')) +
        row(t('set.price_kwh'), '', numIn('costs.kwh', co.kwh, cu + '/kWh')) +
        row(t('set.watts'), t('set.watts_sub'), numIn('costs.watts', co.watts, 'W')) +
        '<div class="sub-h">' + t('set.meter') + '</div>' +
        row(t('set.meter_on'), t('set.meter_on_sub'), sw('power.enabled', p.enabled)) +
        row(t('set.meter_w'), esc(entName(p.power)), inp('power.power', p.power, 'sensor.printer_plug_power', 'dl-ents', 'wide'), hid(p.enabled)) +
        row(t('set.meter_kwh'), esc(entName(p.energy)) || t('set.meter_kwh_sub'), inp('power.energy', p.energy, 'sensor.printer_plug_energy', 'dl-ents', 'wide'), hid(p.enabled)) + entList();
    }
    if (tab === 'screen') {
      const sv = c.saver, nt = c.night, rm = c.room;
      return '<h3>' + t('set.screen') + '</h3>' +
        '<div class="sub-h" style="margin-top:6px">' + t('set.saver') + '</div>' +
        row(t('set.saver_after'), t('set.saver_sub'),
          seg('saver.minutes', sv.minutes, [[0, t('set.off')], [1, t('set.min', { n: 1 })], [5, t('set.min', { n: 5 })], [15, t('set.min', { n: 15 })], [30, t('set.min', { n: 30 })]])) +
        row(t('set.saver_print'), '', sw('saver.only_printing', sv.only_printing)) +
        '<div class="sub-h">' + t('set.night') + '</div>' +
        row(t('set.night_on'), '', sw('night.enabled', nt.enabled)) +
        row(t('set.night_range'), t('set.night_range_sub'), '<span class="rowc">' + inp('night.start', nt.start, '22:00', '', 'sm') + '<em>' + t('set.to') + '</em>' + inp('night.end', nt.end, '07:00', '', 'sm') + '</span>', hid(nt.enabled)) +
        row(t('set.night_mode'), '', seg('night.mode', nt.mode, [['dim', t('set.dim')], ['black', t('set.black')]]), hid(nt.enabled)) +
        row(t('set.night_print'), '', sw('night.not_printing', nt.not_printing), hid(nt.enabled)) +
        '<div class="sub-h">' + t('set.room') + '</div>' +
        row(t('set.room_on'), t('set.room_sub'), sw('room.enabled', rm.enabled)) +
        row(t('set.room_t'), esc(entName(rm.temp)), inp('room.temp', rm.temp, 'sensor.…_temperature', 'dl-ents', 'wide'), hid(rm.enabled)) +
        row(t('set.room_h'), esc(entName(rm.hum)), inp('room.hum', rm.hum, 'sensor.…_humidity', 'dl-ents', 'wide'), hid(rm.enabled)) +
        row(t('set.room_c'), esc(entName(rm.co2)), inp('room.co2', rm.co2, 'sensor.…_co2', 'dl-ents', 'wide'), hid(rm.enabled)) + entList();
    }
    if (tab === 'network') {
      const f = c.network;
      return '<h3>' + t('set.net') + '</h3><p class="hint-top">' + t('set.net_hint') + '</p>' +
        row(t('set.net_on'), t('set.net_on_sub'), sw('network.enabled', f.enabled)) +
        row(t('set.net_ctl'), t('set.net_ctl_sub'), sw('network.control', f.control), hid(f.enabled)) +
        '<div class="sub-h"' + hid(f.enabled) + '>' + t('set.entities') + '</div>' +
        row(t('set.net_sw'), esc(entName(f.switch)), inp('network.switch', f.switch, 'switch.…', 'dl-ents', 'wide'), hid(f.enabled)) +
        row(t('set.net_tr'), esc(entName(f.tracker)), inp('network.tracker', f.tracker, 'device_tracker.…', 'dl-ents', 'wide'), hid(f.enabled)) + entList();
    }
    const th = de.classList.contains('liquid') ? 'liquid' : 'standard';
    const pf = prefs.perf || 'high';
    return '<h3>' + t('set.design') + '</h3><p class="hint-top">' + t('set.design_hint') + '</p>' +
      row(t('set.theme'), t('set.theme_sub'), seg('#theme', th, [['standard', t('set.th_std')], ['liquid', t('set.th_liquid')]])) +
      row(t('set.perf'), t('set.perf_sub'), seg('#perf', pf, [['high', t('set.pf_high')], ['mid', t('set.pf_mid')], ['low', t('set.pf_low')]]));
  }

  function draw() {
    const c = PM.cfg();
    const body = $('#modal-body');
    if (!body.querySelector('.set-wrap') && body.innerHTML) return;   // another dialog is open
    const scroll = body.querySelector('.set-main') ? body.querySelector('.set-main').scrollTop : 0;
    body.innerHTML = '<div class="set-wrap"><nav class="set-side"><h2>' + t('set.title') + '</h2>' +
      TABS.map(([id, l, p]) => '<button class="tab' + (id === tab ? ' act' : '') + '" data-tab="' + id + '">' + ico(p) + t(l) + '</button>').join('') +
      '</nav><div class="set-main">' + page(c) + '</div></div>';
    body.querySelector('.set-main').scrollTop = scroll;
    if (window.LiquidTheme) LiquidTheme.refresh();
  }

  function setPath(obj, path, val) {
    const [a, b] = path.split('.');
    return b ? { [a]: Object.assign({}, obj[a], { [b]: val }) } : { [a]: val };
  }
  async function save(path, val) {
    const c = PM.cfg();
    const patch = setPath(c, path, val);
    // apply locally right away so the dialog does not jump
    const S = PM.state(); if (S && S.config) Object.assign(S.config.settings, JSON.parse(JSON.stringify(Object.assign({}, c, patch))));
    if (path === 'language') PM.render();
    draw();
    try {
      const r = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      if (!r.ok) throw new Error(r.status);
      const j = await r.json(); if (S && S.config) S.config.settings = j;
      PM.poll();
    } catch (e) { PM.toast(t('toast.not_saved'), t('hdr.server_down'), true); }
  }

  function setTheme(th) {
    prefs.theme = th; savePrefs();
    if (window.LiquidTheme) { if (th === 'liquid') LiquidTheme.enable(); else LiquidTheme.disable(); } else de.classList.toggle('liquid', th === 'liquid');
  }

  async function loadLists() {
    try { ents = (await (await fetch('/api/ha/entities', { cache: 'no-store' })).json()).entities || []; } catch (e) { ents = []; }
    try { notifySvc = (await (await fetch('/api/ha/notify', { cache: 'no-store' })).json()).services || []; } catch (e) { notifySvc = []; }
    if (!$('#modal').hidden && $('.set-main')) draw();
  }
  const numKeys = /^(camera\.interval|saver\.minutes|warn\.|costs\.(kg|kwh|watts))/;
  function open() {
    loadLists();
    PM.modal('');
    $('#modal-box').classList.add('wide');
    draw();
    const body = $('#modal-body');
    body.onclick = (e) => {
      const tb = e.target.closest('[data-tab]');
      if (tb) { if (tab !== tb.dataset.tab) { tab = tb.dataset.tab; draw(); const sm = $('.set-main'); if (sm) sm.classList.add('anim'); } return; }
      const s = e.target.closest('[data-sw]');
      if (s) {
        const k = s.dataset.sw, on = s.getAttribute('aria-checked') !== 'true';
        if (k === '@camera_switch') { s.setAttribute('aria-checked', on); PM.control('camera_switch'); return; }
        save(k, on); return;
      }
      const b = e.target.closest('[data-seg] button');
      if (b) {
        const k = b.parentNode.dataset.seg, val = b.dataset.v;
        b.parentNode.querySelectorAll('button').forEach((x) => x.classList.toggle('act', x === b));
        if (k === '#theme') { setTheme(val); return; }
        if (k === '#perf') { prefs.perf = val; savePrefs(); de.classList.toggle('lite', val !== 'high'); if (window.LiquidTheme) LiquidTheme.setLevel({ high: 0, mid: 1, low: 2 }[val]); return; }
        save(k, numKeys.test(k) ? +val : val);
      }
    };
    body.onchange = (e) => {
      const sl = e.target.closest('[data-sel]'); if (sl) { save(sl.dataset.sel, sl.value); return; }
      const i = e.target.closest('[data-in]'); if (!i) return;
      const val = i.value.trim();
      save(i.dataset.in, numKeys.test(i.dataset.in) ? val.replace(',', '.') : (i.dataset.in === 'costs.currency' ? val.toUpperCase() : val));
    };
    body.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('[data-in]')) e.target.blur(); };
  }
  // "Test connection" and "Send test" (registered once on the dialog)
  $('#modal-body').addEventListener('click', async (e) => {
    if (!e.target.closest('#cam-test')) return;
    const out = $('#cam-test-res'); out.textContent = t('set.test_run'); out.style.color = '';
    try {
      const j = await (await fetch('/api/camera/hls?refresh=1', { cache: 'no-store' })).json();
      if (j.url) { out.textContent = t('set.test_ok'); out.style.color = '#5ee2c4'; }
      else { out.textContent = PM.errText(j.code, j.error) || 'Error'; out.style.color = '#ff8a80'; }
    } catch (err) { out.textContent = t('hdr.server_down'); out.style.color = '#ff8a80'; }
  });
  $('#modal-body').addEventListener('click', async (e) => {
    if (!e.target.closest('#push-test')) return;
    const out = $('#push-res'); out.textContent = t('set.push_sending'); out.style.color = '';
    try {
      const j = await (await fetch('/api/notify/test', { method: 'POST' })).json();
      out.textContent = j.ok ? t('set.push_ok') : (j.errors || ['Error']).map((x) => (x.code ? PM.errText(x.code, x.text) : x.text || x)).join(' · ');
      out.style.color = j.ok ? '#5ee2c4' : '#ff8a80';
    } catch (err) { out.textContent = t('hdr.server_down'); out.style.color = '#ff8a80'; }
  });
  $('#btn-set').addEventListener('click', open);
  addEventListener('keydown', (e) => { if (e.key === 's' && !e.target.closest('input') && $('#modal').hidden) open(); });
})();
