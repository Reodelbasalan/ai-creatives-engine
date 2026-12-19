/* Theme picker + motion helpers. Looks only: nothing here reads or writes app data. */
(function () {
  'use strict';
  var root = document.documentElement;
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }

  // ---------- theme ----------
  // [id, name]. Colours are in theme-palette.css. Names that start with "midnight" are dark; index.html sets the saved one before the page shows.
  var THEMES = {
    Light: [['rose', 'Ros\u00e9'], ['ocean', 'Ocean'], ['lavender', 'Lavender'], ['emerald', 'Emerald'], ['sunset', 'Sunset'], ['cloud', 'Cloud']],
    Dark: [['midnight', 'Gold'], ['midnight-blue', 'Blue'], ['midnight-rose', 'Rose'], ['midnight-emerald', 'Emerald'], ['midnight-violet', 'Violet'], ['midnight-silver', 'Silver']]
  };
  var thBtn, thPop;
  function markPicks() {
    $$('button', thPop).forEach(function (b) {
      var on = b.dataset.pick === root.dataset.theme;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      if (on) thBtn.querySelector('b').textContent = b.title;
    });
  }
  function setTheme(t, at) {
    if (t === root.dataset.theme) return;
    function apply() {
      root.dataset.theme = t;
      root.dataset.mode = /^midnight/.test(t) ? 'dark' : 'light';
      markPicks(); later(true);
    }
    try { localStorage.setItem('ace_theme', t); } catch (e) {}
    if (!document.startViewTransition || calm.matches || document.hidden) return apply();
    var r = at.getBoundingClientRect();
    root.style.setProperty('--tx', Math.round(r.left + r.width / 2) + 'px');
    root.style.setProperty('--ty', Math.round(r.top + r.height / 2) + 'px');
    root.classList.add('theming');
    var done = function () { if (root.dataset.theme === t) root.classList.remove('theming'); };
    var v = document.startViewTransition(apply);
    v.ready.catch(function () {});                     // skipped when another pick follows right away
    v.finished.then(done, done);
  }
  function openPicker(on) {
    thPop.classList.toggle('on', on);
    thBtn.setAttribute('aria-expanded', on);
  }
  function initPicker() {
    var box = document.querySelector('.th-pick');
    if (!box) return;
    box.innerHTML = '<button type="button" class="th-btn" aria-expanded="false"><i class="th-dot"></i>Theme<b></b>'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg></button>'
      + '<div class="th-pop" role="group" aria-label="Themes">' + Object.keys(THEMES).map(function (g) {
        return '<p>' + g + '</p><div>' + THEMES[g].map(function (x) {
          return '<button type="button" data-pick="' + x[0] + '" title="' + (g === 'Dark' ? 'Midnight ' : '') + x[1] + '"><i></i>' + x[1] + '</button>';
        }).join('') + '</div>';
      }).join('') + '</div>';
    thBtn = box.firstChild; thPop = box.lastChild;
    thBtn.addEventListener('click', function () { openPicker(!thPop.classList.contains('on')); });
    thPop.addEventListener('click', function (e) { var b = e.target.closest('[data-pick]'); if (b) setTheme(b.dataset.pick, b); });
    document.addEventListener('pointerdown', function (e) { if (!box.contains(e.target)) openPicker(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !thPop.classList.contains('on')) return;
      if (thPop.contains(document.activeElement)) thBtn.focus();
      openPicker(false);
    });
    markPicks();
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

  // Position work runs once per frame, all reads first and then all writes, so long pages are measured only once.
  var due = false, dueJump = false;
  function later(jump) {
    dueJump = dueJump || !!jump;
    if (due) return;
    due = true;
    var ran = false, go = function () { if (ran) return; ran = true; due = false; var j = dueJump; dueJump = false; syncAll(j); };
    requestAnimationFrame(go); setTimeout(go, 250);  // the timer covers tabs in the background
  }

  // ---------- sidebar pills ----------
  var nav, glide, rest;
  function place(pill, item) {
    if (!pill) return;
    if (!item || !item.offsetHeight) { pill.classList.remove('on'); return; }
    pill.style.height = item.offsetHeight + 'px';
    pill.style.transform = 'translateY(' + item.offsetTop + 'px)';
    pill.classList.add('on');
  }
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
    new MutationObserver(function (m) { if (m.some(function (x) { return x.target !== rest && x.target !== glide; })) later(); }).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    window.addEventListener('resize', function () { later(true); });
  }

  // ---------- sliding pill in filters and tabs ----------
  var SEGS = '.proj-date-presets,.ob-tabs,.sp-tabs,.fu-cat-tabs,.ct-tabs,.fin-tabs';
  function segRead(box) {
    var on = null, i, k = box.children;
    for (i = 0; i < k.length; i++) if (k[i].tagName === 'BUTTON' && (k[i].classList.contains('active') || k[i].classList.contains('on'))) { on = k[i]; break; }
    var w = on ? on.offsetWidth : 0;
    return { box: box, on: w ? on : null, w: w, h: w && on.offsetHeight, x: w && on.offsetLeft, y: w && on.offsetTop, r: w ? getComputedStyle(on).borderRadius : '' };
  }
  function segWrite(d, jump) {
    var box = d.box, ind = box._ind, key = [d.w, d.h, d.x, d.y, d.r].join();
    if (!ind || ind.parentNode !== box) {
      ind = box._ind = document.createElement('i');
      ind.className = 'seg-ind jump'; ind.setAttribute('aria-hidden', 'true');
      box.appendChild(ind); box._at = box._key = null;
    }
    if (!d.on) {
      if (box._key !== 'none') { ind.style.opacity = 0; box.classList.remove('seg-ready'); box._at = null; box._key = 'none'; }
      return;
    }
    if (box._at === d.on && box._key === key) return;   // already there, or on its way
    if (!box._at) jump = true;                          // first time seen: appear in place, no flying in
    ind.classList.toggle('jump', !!jump);
    ind.style.opacity = 1;
    ind.style.width = d.w + 'px'; ind.style.height = d.h + 'px';
    ind.style.borderRadius = d.r;
    ind.style.transform = 'translate(' + d.x + 'px,' + d.y + 'px)';
    box.classList.add('seg-ready'); box._at = d.on; box._key = key;
    if (jump) requestAnimationFrame(function () { requestAnimationFrame(function () { ind.classList.remove('jump'); }); });
  }
  function initSegs() {
    $$(SEGS).forEach(function (box) {
      if (box._seg) return;
      box._seg = true; box.classList.add('seg-on');
      new MutationObserver(function (m) {
        if (m.every(function (x) { return x.target === box._ind || (x.type === 'attributes' && x.target === box); })) return;
        later();
      }).observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
      if (window.ResizeObserver) new ResizeObserver(function () { later(true); }).observe(box);
    });
  }
  function syncAll(jump) {
    var pg = document.querySelector('.page.active'), it = nav && nav.querySelector('.nav-item.active');
    var at = it && it.offsetHeight ? [it.offsetHeight, it.offsetTop] : null;
    var segs = pg ? $$(SEGS, pg).filter(function (b) { return b._seg; }).map(segRead) : [];
    if (rest) {
      rest.classList.toggle('on', !!at);
      if (at) { rest.style.height = at[0] + 'px'; rest.style.transform = 'translateY(' + at[1] + 'px)'; }
    }
    segs.forEach(function (d) { segWrite(d, jump); });
  }

  // ---------- numbers count to their new value ----------
  var NUM = /^([^\dA-Za-z]*)([\d,]+)(\.\d+)?(x|%)?$/;
  function fit(el, t) { var n = Math.max(6, t.trim().length); if (n !== el._len) { el._len = n; el.style.setProperty('--len', n); } }   // theme.css sizes the number by this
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
    if (calm.matches || document.hidden || from === to || !el.closest('.page.active')) return;
    var t0 = performance.now(), D = 650, done = false;
    // same text node each time: the app's own watchers look for new elements, not for text
    function put(s) { el._shown = s; if (el.firstChild && el.firstChild.nodeType === 3) el.firstChild.nodeValue = s; else el.textContent = s; }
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
  function initCounts(r) {
    $$('.stat-val', r).forEach(function (el) {
      if (el._cnt) return; el._cnt = true; el._shown = el.textContent; fit(el, el._shown);
      new MutationObserver(function () { countTo(el); }).observe(el, { childList: true, characterData: true, subtree: true });
    });
  }

  // ---------- page opens ----------
  var EASE = 'cubic-bezier(.2,.8,.2,1)';
  function play(el, from, ms, wait) { if (el.animate) el.animate([from, {}], { duration: ms, delay: wait, easing: EASE, fill: 'backwards' }); }
  // Parts rise in one after another. Only the first few: a long list has thousands of rows below the screen.
  function enter(id) {
    var pg = document.getElementById('page-' + id);
    if (!pg) return;
    initSegs(); initCounts(pg); later(true);
    if (calm.matches || document.hidden) return;
    var up = { opacity: 0, transform: 'translateY(14px) scale(.988)' }, side = { opacity: 0, transform: 'translateX(-10px)' }, fade = { opacity: 0 }, n = 0, i, k = pg.children;
    for (i = 0; i < k.length && n < 8; i++) {
      if (/^(STYLE|SCRIPT)$/.test(k[i].tagName) || /modal/.test(k[i].className) || k[i].style.position === 'fixed') continue;
      play(k[i], k[i].getElementsByTagName('*').length > 600 ? fade : up, 500, Math.min(n++, 5) * 55);   // moving a long list would lay it out again
    }
    var c = pg.querySelectorAll('.stat-card,.pipe-col'), r = pg.querySelectorAll('.table-row');
    for (i = 0; i < c.length && i < 12; i++) play(c[i], up, 550, 60 + (i % 6) * 60);
    for (i = 0; i < r.length && i < 12; i++) play(r[i], side, 400, i * 30);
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
      try { title(p); enter(p); if (!was || was.id !== 'page-' + p) window.scrollTo(0, 0); } catch (e) {}   // a new page opens from its top; scrolling comes last because it lays out the page
      return out;
    };
  }

  // ---------- tooltips on chart bars ----------
  var tip, tipSvg = null;
  function tipBox() { if (!tip) { tip = document.createElement('div'); tip.className = 'ctip fix'; document.body.appendChild(tip); } return tip; }
  document.addEventListener('pointerover', function (e) {
    var r = e.target.closest && e.target.closest('[data-tip]');
    var sv = r ? r.ownerSVGElement : null;
    if (tipSvg !== sv) { if (tipSvg) tipSvg.classList.remove('tip-on'); if (sv) sv.classList.add('tip-on'); tipSvg = sv; }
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
    initPicker(); initNav(); initSegs(); initCounts(); initPages(); later(true);
    setTimeout(function () { root.classList.remove('has-login'); }, 2500);   // saved login expired: show the form
    var act = document.querySelector('.page.active'); if (act) enter(act.id.slice(5));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { later(true); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
