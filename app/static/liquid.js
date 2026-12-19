/* "Liquid Glass" theme: pure-CSS glass (lightweight) + intro animation, pointer light and a sliding selection indicator.
   (Heavy SVG refraction is deliberately not used – too slow on small devices.) */
(function () {
  const root = document.documentElement;
  const GLOW = '.glass, .mrow, .icon-btn, .search, .res';
  let on = false, level = 0, raf = 0, lastGlow = null;

  function tabs(seg) {
    if (seg.classList.contains('lq')) return;
    const btns = [...seg.querySelectorAll('button')]; if (!btns.length) return;
    seg.classList.add('lq');
    const ind = document.createElement('div'); ind.className = 'lq-ind'; ind.setAttribute('aria-hidden', 'true');
    seg.insertBefore(ind, seg.firstChild);
    const place = (animate) => {
      const b = seg.querySelector('button.act') || btns[0];
      ind.style.transition = animate ? 'transform .6s cubic-bezier(.3,1.5,.5,1), width .45s cubic-bezier(.3,1.3,.5,1)' : 'none';
      ind.style.width = b.offsetWidth + 'px'; ind.style.height = b.offsetHeight + 'px';
      ind.style.transform = `translate(${b.offsetLeft}px,${b.offsetTop}px)`;
    };
    place(false);
    new MutationObserver(() => place(true)).observe(seg, { subtree: true, attributes: true, attributeFilter: ['class'] });
  }

  function refresh() {
    if (!on) return;
    document.querySelectorAll('.seg').forEach(tabs);
  }

  function destroyAll() {
    document.querySelectorAll('.lq-ind').forEach((n) => n.remove());
    document.querySelectorAll('.seg.lq').forEach((n) => n.classList.remove('lq'));
  }

  /* Light follows the pointer (only at high performance, only on the element under the pointer) */
  document.addEventListener('pointermove', (e) => {
    if (!on || level > 0 || e.pointerType === 'touch') return;
    const el = e.target.closest && e.target.closest(GLOW);
    const x = e.clientX, y = e.clientY;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (lastGlow && lastGlow !== el) { lastGlow.style.removeProperty('--mx'); lastGlow.style.removeProperty('--my'); }
      lastGlow = el;
      if (!el) return;
      const r = el.getBoundingClientRect(), k = r.width ? el.offsetWidth / r.width : 1;
      el.style.setProperty('--mx', ((x - r.left) * k) + 'px'); el.style.setProperty('--my', ((y - r.top) * k) + 'px');
    });
  }, { passive: true });

  function enable() {
    on = true; root.classList.add('liquid');
    if (level < 2) {
      let i = 0; document.querySelectorAll('.glass, .mrow, .icon-btn, .ha-card').forEach((n) => n.style.setProperty('--i', Math.min(i++, 14)));
      root.classList.add('lg-intro'); setTimeout(() => root.classList.remove('lg-intro'), 1800);
    }
    refresh(); return Promise.resolve(true);
  }
  function disable() { on = false; root.classList.remove('liquid', 'lg-intro'); destroyAll(); }
  function setLevel(n) { level = n; }

  window.LiquidTheme = { enable, disable, refresh, setLevel, isOn: () => on };
})();
