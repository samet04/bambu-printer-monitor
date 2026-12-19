/* Printer Monitor – camera: live video (HLS from Home Assistant or straight from the printer), snapshots or go2rtc */
(function () {
  const t = (k, v) => I18N.t(k, v);
  let hlsLoading = null;
  function loadHls() {
    if (window.Hls) return Promise.resolve();
    return hlsLoading || (hlsLoading = new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = '/static/vendor/hls.light.min.js'; s.onload = ok; s.onerror = () => { hlsLoading = null; no(new Error(t('cam.player'))); };
      document.head.appendChild(s);
    }));
  }

  /* Mount a camera into an element. cfg = settings.camera. Returns { destroy() } */
  function mount(el, cfg) {
    el.innerHTML = '';
    el.dataset.fit = cfg.fit || 'cover';
    let dead = false, timer = null, retry = null, hls = null, wd = null, fails = 0, inner = null;
    const status = (txt) => {
      let m = el.querySelector('.cam-msg');
      if (!txt) { if (m) m.remove(); return; }
      if (!m) { m = document.createElement('div'); m.className = 'cam-msg'; el.appendChild(m); }
      m.textContent = txt;
    };
    const badge = document.createElement('div');
    badge.className = 'cam-live'; badge.innerHTML = '<i></i>LIVE';

    if (cfg.mode === 'go2rtc') {
      const base = (cfg.go2rtc_url || ('http://' + location.hostname + ':1984')).replace(/\/+$/, '');
      const f = document.createElement('iframe');
      f.className = 'cam-media';
      f.src = base + '/stream.html?src=' + encodeURIComponent(cfg.go2rtc_src || 'printer') + '&mode=webrtc,mse,hls,mjpeg';
      f.allow = 'autoplay; fullscreen'; f.setAttribute('frameborder', '0');
      el.append(f, badge);
      return { destroy() { dead = true; el.innerHTML = ''; } };
    }

    if (cfg.mode === 'snapshot') {
      const img = new Image(); img.className = 'cam-media'; img.alt = t('cam.title');
      el.append(img, badge); status(t('cam.loading'));
      badge.innerHTML = '<i></i>' + (cfg.interval < 1.5 ? 'LIVE' : t('cam.every', { n: String(cfg.interval).replace('.', I18N.lang === 'de' ? ',' : '.') }));
      const load = () => {
        if (dead) return;
        if (document.hidden) { timer = setTimeout(load, 2000); return; }
        const n = new Image();
        n.onload = () => { if (dead) return; img.src = n.src; status(''); timer = setTimeout(load, cfg.interval * 1000); };
        n.onerror = () => { status(t('cam.no_img')); timer = setTimeout(load, 5000); };
        n.src = '/api/camera?t=' + Date.now();
      };
      load();
      return { destroy() { dead = true; clearTimeout(timer); el.innerHTML = ''; } };
    }

    // HLS video ("hls" = via Home Assistant, "direct" = the server pulls RTSP from the printer)
    const video = document.createElement('video');
    video.className = 'cam-media'; video.muted = true; video.autoplay = true; video.playsInline = true;
    video.setAttribute('playsinline', ''); video.setAttribute('muted', '');
    el.append(video, badge); status(t('cam.starting'));
    video.addEventListener('playing', () => { status(''); fails = 0; });
    const fallback = () => {   // video does not work → switch to snapshots automatically
      dead = true; clearTimeout(retry); clearInterval(wd);
      if (hls) { hls.destroy(); hls = null; }
      console.warn('Printer Monitor: video not playable – switching to snapshots');
      inner = mount(el, Object.assign({}, cfg, { mode: 'snapshot', interval: 1 }));
    };
    const restart = (msg) => {
      if (dead) return;
      if (hls) { hls.destroy(); hls = null; }
      if (++fails >= 3 && cfg.mode !== 'direct') { fallback(); return; }
      status(msg || t('cam.reconnect'));
      clearTimeout(retry); retry = setTimeout(() => start(true), 3000);
    };
    async function start(refresh) {
      if (dead) return;
      try {
        const r = await fetch('/api/camera/hls' + (refresh ? '?refresh=1' : ''), { cache: 'no-store' });
        const j = await r.json();
        if (!j.url) throw new Error((j.code && t('err.' + j.code)) || j.error || t('cam.no_stream'));
        if (dead) return;
        let useHls = false;
        try { await loadHls(); useHls = window.Hls && Hls.isSupported(); } catch (e) { useHls = false; }
        if (useHls) {
          hls = new Hls({ lowLatencyMode: true, liveSyncDurationCount: 2, liveMaxLatencyDurationCount: 6, maxLiveSyncPlaybackRate: 1.5, backBufferLength: 8 });
          hls.on(Hls.Events.ERROR, (ev, d) => { if (d.fatal) { console.warn('Printer Monitor HLS:', d.type, d.details); restart(); } });
          hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
          hls.loadSource(j.url); hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = j.url; video.play().catch(() => {});
        } else throw new Error(t('cam.no_play'));
      } catch (e) {
        if (++fails >= 3 && cfg.mode !== 'direct') { fallback(); return; }
        status((e && e.message) || t('cam.unreachable'));
        clearTimeout(retry); retry = setTimeout(() => start(true), 8000);
      }
    }
    start(false);
    // watchdog: if the picture freezes for 15 s, fetch the stream again
    let lastT = -1, stall = 0;
    wd = setInterval(() => {
      if (dead || document.hidden) return;
      if (video.currentTime === lastT) { if (++stall >= 3) { stall = 0; restart(t('cam.stalled')); } }
      else { stall = 0; lastT = video.currentTime; }
    }, 5000);
    return {
      destroy() {
        if (inner) { inner.destroy(); inner = null; return; }
        dead = true; clearTimeout(retry); clearInterval(wd);
        if (hls) hls.destroy();
        video.removeAttribute('src'); try { video.load(); } catch (e) { /* ignore */ }
        el.innerHTML = '';
      }
    };
  }

  window.PMCam = { mount };
})();
