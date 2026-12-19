/* Theme picker + motion helpers. Looks only: nothing here reads or writes app data. */
(function () {
  'use strict';
  var root = document.documentElement;
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }

  // ---------- theme ----------
  function markPicks() {
    $$('.th-pick button').forEach(function (b) {
      var on = b.dataset.pick === root.dataset.theme;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    });
  }
  function setTheme(t) {
    if (t === root.dataset.theme) return;
    root.classList.add('theming');
    root.dataset.theme = t;
    try { localStorage.setItem('ace_theme', t); } catch (e) {}
    markPicks();
    setTimeout(function () { root.classList.remove('theming'); syncAll(true); }, 450);
  }

  // ---------- light follows the mouse in cards ----------
  var CARDS = '.stat-card,.form-card,.pipe-col,.editor-card';
  document.addEventListener('pointermove', function (e) {
    if (e.pointerType === 'touch') return;
    var el = e.target.closest && e.target.closest(CARDS);
    for (; el; el = el.parentElement && el.parentElement.closest(CARDS)) {
      var r = el.getBoundingClientRect();
      el.style.setProperty('--mx', Math.round(e.clientX - r.left) + 'px');
      el.style.setProperty('--my', Math.round(e.clientY - r.top) + 'px');
    }
  }, { passive: true });

  // ---------- sidebar pills ----------
  var nav, glide, rest;
  function place(pill, item) {
    if (!pill) return;
    if (!item || !item.offsetHeight) { pill.classList.remove('on'); return; }
    pill.style.height = item.offsetHeight + 'px';
    pill.style.transform = 'translateY(' + item.offsetTop + 'px)';
    pill.classList.add('on');
  }
  function restNow() { if (nav) place(rest, nav.querySelector('.nav-item.active')); }
  function initNav() {
    nav = document.querySelector('.sidebar-nav');
    if (!nav) return;
    glide = document.createElement('i'); glide.className = 'nav-glide';
    rest = document.createElement('i'); rest.className = 'nav-rest';
    nav.appendChild(rest); nav.appendChild(glide);
    nav.addEventListener('pointerover', function (e) {
      var it = e.target.closest('.nav-item');
      if (it && e.pointerType !== 'touch') {
        if (!glide.classList.contains('on')) { glide.style.transition = 'opacity .2s'; place(glide, it); void glide.offsetWidth; glide.style.transition = ''; }
        else place(glide, it);
      }
    });
    nav.addEventListener('pointerleave', function () { glide.classList.remove('on'); });
    new MutationObserver(function (m) { if (m.some(function (x) { return x.target !== rest && x.target !== glide; })) restNow(); }).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    window.addEventListener('resize', restNow);
  }

  // ---------- sliding pill in filters and tabs ----------
  var SEGS = '.proj-date-presets,.ob-tabs,.sp-tabs,.fu-cat-tabs,.ct-tabs,.fin-tabs';
  function segSync(box, jump) {
    var on = null, i, k = box.children;
    for (i = 0; i < k.length; i++) if (k[i].tagName === 'BUTTON' && (k[i].classList.contains('active') || k[i].classList.contains('on'))) { on = k[i]; break; }
    var ind = box._ind;
    if (!ind || ind.parentNode !== box) {
      ind = box._ind = document.createElement('i');
      ind.className = 'seg-ind jump'; ind.setAttribute('aria-hidden', 'true');
      box.appendChild(ind); jump = true;
    }
    if (!on || !on.offsetWidth) { ind.style.opacity = 0; box.classList.remove('seg-ready'); box._at = null; return; }
    if (!box._at) jump = true;                       // first time seen: appear in place, no flying in
    ind.classList.toggle('jump', !!jump);
    ind.style.opacity = 1;
    ind.style.width = on.offsetWidth + 'px'; ind.style.height = on.offsetHeight + 'px';
    ind.style.borderRadius = getComputedStyle(on).borderRadius;
    ind.style.transform = 'translate(' + on.offsetLeft + 'px,' + on.offsetTop + 'px)';
    box.classList.add('seg-ready'); box._at = on;
    if (jump) { void ind.offsetWidth; ind.classList.remove('jump'); }
  }
  function initSegs() {
    $$(SEGS).forEach(function (box) {
      if (box._seg) return;
      box._seg = true; box.classList.add('seg-on');
      new MutationObserver(function (m) {
        if (m.every(function (x) { return x.target === box._ind || (x.type === 'attributes' && x.target === box); })) return;
        segSync(box);
      }).observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
      if (window.ResizeObserver) new ResizeObserver(function () { segSync(box, true); }).observe(box);
      segSync(box, true);
    });
  }
  function syncAll(jump) { restNow(); $$(SEGS).forEach(function (b) { if (b._seg) segSync(b, jump); }); }

  // ---------- numbers count to their new value ----------
  var NUM = /^([^\dA-Za-z]*)([\d,]+)(\.\d+)?(x|%)?$/;
  function fit(el, t) { el.style.setProperty('--len', Math.max(6, t.trim().length)); }   // theme.css sizes the number by this
  function countTo(el) {
    var t = el.textContent;
    if (t === el._shown) return;
    fit(el, t);
    if (el.children.length) return;
    var m = NUM.exec(t.trim()), from = el._num || 0, tok = el._tok = (el._tok || 0) + 1;
    el._shown = t;
    if (!m) { el._num = 0; return; }
    var to = parseFloat((m[2] + (m[3] || '')).replace(/,/g, '')), dec = m[3] ? m[3].length - 1 : 0;
    el._num = to;
    if (calm.matches || document.hidden || from === to || !el.offsetWidth) return;
    var t0 = performance.now(), D = 650, done = false;
    function put(s) { el._shown = s; el.textContent = s; }
    function end() { if (!done && el._tok === tok) { done = true; put(t); } }
    function step(now) {
      if (done || el._tok !== tok) return;
      var p = Math.min(1, (now - t0) / D), v = from + (to - from) * (1 - Math.pow(1 - p, 3));
      if (p >= 1) return end();
      put(m[1] + v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + (m[4] || ''));
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
    setTimeout(end, D + 250);                        // the true value always lands, even if frames stop
  }
  function initCounts() {
    $$('.stat-val').forEach(function (el) {
      if (el._cnt) return; el._cnt = true; el._shown = el.textContent; fit(el, el._shown);
      new MutationObserver(function () { countTo(el); }).observe(el, { childList: true, characterData: true, subtree: true });
    });
  }

  // ---------- page opens ----------
  var pgT;
  function enter(id) {
    var pg = document.getElementById('page-' + id);
    if (!pg) return;
    $$('.page.pg-in').forEach(function (p) { p.classList.remove('pg-in'); });
    void pg.offsetWidth; pg.classList.add('pg-in');
    clearTimeout(pgT); pgT = setTimeout(function () { pg.classList.remove('pg-in'); }, 1600);
    initSegs(); initCounts(); syncAll(true);
  }
  // pages without a title of their own show their menu name, not their code name
  function title(p) {
    var h = document.getElementById('topbar-title'), n = document.getElementById('nav-' + p);
    if (!h || !n || h.textContent !== p) return;
    var t = Array.prototype.filter.call(n.childNodes, function (c) { return c.nodeType === 3 && c.nodeValue.trim(); })[0];
    if (t) h.textContent = t.nodeValue.trim();
  }
  function initPages() {
    if (typeof window.showPage !== 'function') return;
    var orig = window.showPage;
    window.showPage = function (p) {
      var was = document.querySelector('.page.active'), out = orig.apply(this, arguments);
      try { if (!was || was.id !== 'page-' + p) window.scrollTo(0, 0); title(p); enter(p); } catch (e) {}   // a new page opens from its top
      return out;
    };
  }

  // ---------- tooltips on chart bars ----------
  var tip;
  function tipBox() { if (!tip) { tip = document.createElement('div'); tip.className = 'ctip fix'; document.body.appendChild(tip); } return tip; }
  document.addEventListener('pointerover', function (e) {
    var r = e.target.closest && e.target.closest('[data-tip]');
    if (!r) { if (tip) tip.classList.remove('on'); return; }
    var b = tipBox(), p = r.dataset.tip.split('|'); b.textContent = p[0];
    if (p[1]) { var s = document.createElement('b'); s.textContent = p[1]; b.appendChild(s); }
    var q = r.getBoundingClientRect();
    var x = Math.max(6, Math.min(innerWidth - b.offsetWidth - 6, q.left + q.width / 2 - b.offsetWidth / 2));
    var y = q.top - b.offsetHeight - 8; if (y < 6) y = q.bottom + 8;
    b.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)'; b.classList.add('on');
  });

  // ---------- line chart with hover ----------
  function nice(v) {
    if (!(v > 0)) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(v))), s = [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10];
    for (var i = 0; i < s.length; i++) if (s[i] * p >= v - 1e-9) return s[i] * p;
    return v;
  }
  function smooth(p) {
    var s = 'M' + p[0][0] + ',' + p[0][1];
    for (var i = 0; i < p.length - 1; i++) {
      var a = p[i - 1] || p[i], b = p[i], c = p[i + 1], d = p[i + 2] || c, lo = Math.min(b[1], c[1]), hi = Math.max(b[1], c[1]);
      var fit = function (y) { return Math.max(lo, Math.min(hi, y)).toFixed(1); };
      s += 'C' + (b[0] + (c[0] - a[0]) * .18).toFixed(1) + ',' + fit(b[1] + (c[1] - a[1]) * .18) + ' ' + (c[0] - (d[0] - b[0]) * .18).toFixed(1) + ',' + fit(c[1] - (d[1] - b[1]) * .18) + ' ' + c[0] + ',' + c[1];
    }
    return s;
  }
  function short(v) { return v >= 1e6 ? (v / 1e6).toFixed(v % 1e6 ? 1 : 0) + 'M' : v >= 1e3 ? +(v / 1e3).toFixed(1) + 'k' : String(Math.round(v)); }
  /* rows: [{label, total}], fmt: number -> text */
  window.aceLineChart = function (box, rows, fmt) {
    var W = Math.max(300, box.clientWidth || 420), H = 190, L = 42, R = 14, T = 14, B = 26, n = rows.length;
    var top = nice(Math.max.apply(null, rows.map(function (r) { return r.total; }))), base = H - B, stepX = (W - L - R) / Math.max(1, n - 1);
    var P = rows.map(function (r, i) { return [+(L + i * stepX).toFixed(1), +(base - r.total / top * (base - T)).toFixed(1)]; });
    var g = '', i, y;
    for (i = 0; i <= 3; i++) { y = base - (base - T) * i / 3; g += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y + '" y2="' + y + '"/><text x="' + (L - 8) + '" y="' + (y + 4) + '" text-anchor="end">' + short(top * i / 3) + '</text>'; }
    var path = smooth(P), id = 'lcg' + (window.aceLineChart.n = (window.aceLineChart.n || 0) + 1);
    box.innerHTML = '<div class="lc"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + rows.map(function (r) { return r.label + ' ' + fmt(r.total); }).join(', ') + '">'
      + '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--yellow)" stop-opacity=".28"/><stop offset="1" stop-color="var(--yellow)" stop-opacity="0"/></linearGradient></defs>'
      + g + '<path class="area" fill="url(#' + id + ')" d="' + path + 'L' + P[n - 1][0] + ',' + base + 'L' + P[0][0] + ',' + base + 'Z"/><path class="line" pathLength="1" d="' + path + '"/>'
      + P.map(function (p) { return '<circle class="pt" r="3.5" cx="' + p[0] + '" cy="' + p[1] + '"/>'; }).join('')
      + rows.map(function (r, k) { return '<text x="' + P[k][0] + '" y="' + (H - 6) + '" text-anchor="' + (k === n - 1 ? 'end' : 'middle') + '">' + r.label + '</text>'; }).join('')
      + '<line class="cx" y1="' + T + '" y2="' + base + '"/><circle class="dot" r="6"/></svg><div class="ctip"></div></div>';
    var wrap = box.firstChild, svg = wrap.firstChild, t = wrap.lastChild, cx = svg.querySelector('.cx'), dot = svg.querySelector('.dot'), labs = $$('text[y="' + (H - 6) + '"]', svg), cur = -1;
    svg.onpointermove = svg.onpointerdown = function (e) {
      var r = svg.getBoundingClientRect(), k = r.width / W, j = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / k - L) / stepX)));
      if (j === cur) return;
      var first = cur < 0; cur = j;
      if (first) { dot.style.transition = 'none'; t.style.transition = 'opacity .15s'; }   // appear in place, then glide
      cx.setAttribute('x1', P[j][0]); cx.setAttribute('x2', P[j][0]); dot.style.cx = P[j][0] + 'px'; dot.style.cy = P[j][1] + 'px';
      labs.forEach(function (l, q) { l.classList.toggle('cur', q === j); });
      t.textContent = rows[j].name || rows[j].label; var b = document.createElement('b'); b.textContent = fmt(rows[j].total); t.appendChild(b);
      var x = P[j][0] * k + 14; if (x + t.offsetWidth > wrap.clientWidth) x = P[j][0] * k - 14 - t.offsetWidth;
      t.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(Math.max(0, Math.min(P[j][1] * k - t.offsetHeight / 2, wrap.clientHeight - t.offsetHeight))) + 'px)';
      svg.classList.add('hovering'); t.classList.add('on');
      if (first) { void t.offsetWidth; dot.getBBox(); dot.style.transition = ''; t.style.transition = ''; }
    };
    svg.onpointerleave = function () { cur = -1; svg.classList.remove('hovering'); t.classList.remove('on'); labs.forEach(function (l) { l.classList.remove('cur'); }); };
  };

  // ---------- start ----------
  function start() {
    $$('.th-pick button').forEach(function (b) { b.addEventListener('click', function () { setTheme(b.dataset.pick); }); });
    markPicks(); initNav(); initSegs(); initCounts(); initPages(); restNow();
    var act = document.querySelector('.page.active'); if (act) enter(act.id.slice(5));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { syncAll(true); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
