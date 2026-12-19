/* Lofi Drift - Frequency Unlisted. Single-feed 24/7 live player.
   ES6-safe (no optional chaining / nullish coalescing) for older smart-TV browsers.
   Shared clock: radio-clock.js maps Unix time onto the feed so every listener is in sync. */
(function () {
  'use strict';
  var STATION = 'lofi-drift';
  var CLOCK = window.FREQ_RADIO_CLOCK || null;
  function $(id) { return document.getElementById(id); }
  var audio = $('player');

  var tracks = [];
  var trivia = {};
  var currentIndex = -1;
  var wantPlay = false;
  var loadToken = 0;

  /* ---------- safe storage ---------- */
  function lsGet(k) { try { return window.localStorage ? window.localStorage.getItem(k) : null; } catch (e) { return null; } }
  function lsSet(k, v) { try { if (window.localStorage) window.localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { if (window.localStorage) window.localStorage.removeItem(k); } catch (e) {} }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(s) {
    s = Number(s);
    if (!isFinite(s) || s < 0) s = 0;
    s = Math.floor(s);
    var m = Math.floor(s / 60), r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }
  function status(msg) { var el = $('status'); if (el) el.textContent = msg || ''; }
  function raf(fn) {
    if (window.requestAnimationFrame) return window.requestAnimationFrame(fn);
    return window.setTimeout(function () { fn(Date.now()); }, 33);
  }

  /* ---------- clock fallback (if radio-clock.js failed to load) ---------- */
  if (!CLOCK) {
    CLOCK = {
      trackDur: function (t) { var d = Number(t && (t.duration_s != null ? t.duration_s : t.duration)); return isFinite(d) && d > 0 ? d : 0; },
      clockTracks: function (list) { return { tracks: (list || []).filter(function (t) { return t && t.file_url; }), skipped: [] }; },
      playheadAt: function (id, list, now) {
        var total = 0, i;
        for (i = 0; i < list.length; i++) total += this.trackDur(list[i]);
        if (!total) return { index: 0, offset: 0, duration: 0 };
        var t = now % total, acc = 0;
        for (i = 0; i < list.length; i++) { var d = this.trackDur(list[i]); if (t < acc + d) return { index: i, offset: t - acc, duration: d }; acc += d; }
        return { index: 0, offset: 0, duration: this.trackDur(list[0]) };
      }
    };
  }

  function getJson(url, cb) {
    try {
      if (window.fetch) {
        window.fetch(url, { cache: 'no-store' }).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (d) { cb(null, d); }, function (e) { cb(e); });
        return;
      }
    } catch (e) {}
    try {
      var x = new XMLHttpRequest();
      x.open('GET', url, true);
      x.onreadystatechange = function () {
        if (x.readyState !== 4) return;
        if (x.status >= 200 && x.status < 300) {
          try { cb(null, JSON.parse(x.responseText)); } catch (e) { cb(e); }
        } else cb(new Error('HTTP ' + x.status));
      };
      x.send();
    } catch (e) { cb(e); }
  }

  function feedTracks(lib) {
    var list = (lib && lib.tracks) || [];
    var lofi = list.filter(function (t) {
      if (!t) return false;
      if (t.origin) return t.origin === 'lofi-drift';
      return t.stations && t.stations.indexOf('lofi-drift') !== -1;
    });
    var ordered = lofi.length && lofi.every(function (t) { return typeof t.feed_position === 'number'; });
    if (ordered) lofi.sort(function (a, b) { return a.feed_position - b.feed_position; });
    return CLOCK.clockTracks(lofi).tracks;
  }
  function head() { return CLOCK.playheadAt(STATION, tracks, Date.now() / 1000); }

  /* ---------- rendering ---------- */
  function renderUpcoming(i) {
    var n = tracks.length, out = [];
    for (var k = 1; k <= 3 && k < n; k++) {
      var t = tracks[(i + k) % n];
      out.push('<li><span class="n">' + k + '.</span><span class="t">' + esc(t.title) + '</span><span class="d">' + fmt(CLOCK.trackDur(t)) + '</span></li>');
    }
    $('upcoming').innerHTML = out.join('');
  }

  function trackKey(t) { return (t.title || '') + '|' + (t.artist || ''); }

  function renderTrivia(t) {
    var a = trivia[t.artist];
    $('trivia-artist').textContent = t.artist || '';
    var home = $('trivia-home'), fact = $('trivia-fact'), src = $('trivia-src'), lic = $('trivia-lic');
    home.textContent = a && a.hometown ? a.hometown : '';
    if (a && a.usable_on_air !== false && (a.fact || a.on_air_line)) {
      fact.textContent = a.fact || a.on_air_line;
      var s = a.fact ? a.fact_source_url : null;
      src.innerHTML = s ? 'Source: <a href="' + esc(s) + '" target="_blank" rel="noopener noreferrer">' + esc(s.replace(/^https?:\/\//, '').split('/')[0]) + '</a>' : '';
    } else {
      fact.textContent = 'No sourced trivia on file for this artist yet.';
      src.innerHTML = '';
    }
    lic.innerHTML = t.license_url ? 'Track licence: <a href="' + esc(t.license_url) + '" target="_blank" rel="noopener noreferrer">' + esc(t.license_name || 'Licence') + '</a>' : '';
  }

  function syncLike() {
    var t = tracks[currentIndex];
    var on = !!(t && lsGet('lofi-drift:like:' + trackKey(t)) === '1');
    $('btn-like').setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function renderNow(i) {
    var t = tracks[i];
    currentIndex = i;
    $('np-artist').textContent = t.artist || '';
    $('np-dash').textContent = '\u2014';
    $('np-title').textContent = t.title || '';
    document.title = (t.artist || '') + ' - ' + (t.title || '') + ' | Lofi Drift';
    renderUpcoming(i);
    renderTrivia(t);
    syncLike();
  }

  function setPlayingUI(on) {
    document.body.classList.toggle('is-playing', on);
    $('btn-play').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('btn-play').setAttribute('aria-label', on ? 'Pause' : 'Play');
  }

  /* ---------- playback locked to shared clock ---------- */
  function startAudio() {
    try {
      var p = audio.play();
      if (p && p.catch) p.catch(function () {
        wantPlay = false;
        setPlayingUI(false);
        status('Press play to listen.');
      });
    } catch (e) { wantPlay = false; setPlayingUI(false); }
  }

  function loadHead(h, autoplay) {
    var t = tracks[h.index];
    var token = ++loadToken;
    if (h.index !== currentIndex) renderNow(h.index);
    if (audio.getAttribute('data-url') !== t.file_url) {
      audio.setAttribute('data-url', t.file_url);
      audio.src = t.file_url;
    }
    function seek() {
      if (token !== loadToken) return;
      var live = head();
      if (live.index !== h.index) { loadHead(live, autoplay); return; }
      try { audio.currentTime = Math.min(live.offset, Math.max(0, (audio.duration || live.duration) - 0.25)); } catch (e) {}
      if (autoplay) startAudio();
    }
    if (audio.readyState >= 1) seek();
    else { (function () { function onMeta() { audio.removeEventListener('loadedmetadata', onMeta); seek(); } audio.addEventListener('loadedmetadata', onMeta); })(); }
    if (autoplay) {
      (function () {
        function onPlaying() {
          audio.removeEventListener('playing', onPlaying);
          if (token !== loadToken) return;
          var live = head();
          if (live.index === currentIndex && Math.abs(audio.currentTime - live.offset) > 0.75) {
            try { audio.currentTime = live.offset; } catch (e) {}
          }
        }
        audio.addEventListener('playing', onPlaying);
      })();
    }
  }

  var corsOK = false, corsChecked = false;
  function play() {
    if (!tracks.length) return;
    wantPlay = true;
    status('');
    if (corsChecked) { if (corsOK) setupAnalyser(); loadHead(head(), true); return; }
    /* Decide CORS before the first media load so <audio> never fails because of crossOrigin. */
    var h = head();
    probeCors(tracks[h.index].file_url, function (ok) {
      corsChecked = true;
      corsOK = ok;
      if (ok) { try { audio.crossOrigin = 'anonymous'; } catch (e) {} setupAnalyser(); }
      if (wantPlay) loadHead(head(), true);
    });
  }
  function pause() { wantPlay = false; try { audio.pause(); } catch (e) {} }
  function togglePlay() { if (wantPlay) pause(); else play(); }

  function sync() {
    if (!tracks.length) return;
    var h = head();
    if (!wantPlay) {
      if (h.index !== currentIndex) renderNow(h.index);
    } else if (h.index !== currentIndex || audio.getAttribute('data-url') !== tracks[h.index].file_url) {
      loadHead(h, true);
    } else if (!audio.paused && audio.readyState >= 1 && Math.abs(audio.currentTime - h.offset) > 1.5) {
      try { audio.currentTime = h.offset; } catch (e) {}
    } else if (audio.paused && !audio.ended && audio.readyState >= 2) {
      startAudio();
    }
    var dur = h.duration || 1;
    var off = (!wantPlay || audio.paused) ? h.offset : audio.currentTime;
    $('live-fill').style.width = Math.max(0, Math.min(100, off / dur * 100)).toFixed(2) + '%';
  }

  audio.addEventListener('playing', function () { setPlayingUI(true); if (audioCtx && audioCtx.state === 'suspended') { try { audioCtx.resume(); } catch (e) {} } });
  audio.addEventListener('pause', function () { if (!wantPlay) setPlayingUI(false); });
  audio.addEventListener('ended', function () { if (wantPlay) loadHead(head(), true); });
  audio.addEventListener('error', function () { if (audio.getAttribute('src')) status('Track failed to load; rejoining the live feed.'); });
  $('btn-play').addEventListener('click', togglePlay);

  /* ---------- likes ---------- */
  $('btn-like').addEventListener('click', function () {
    var t = tracks[currentIndex];
    if (!t) return;
    var k = 'lofi-drift:like:' + trackKey(t);
    var on = lsGet(k) !== '1';
    if (on) lsSet(k, '1'); else lsDel(k);
    syncLike();
    var btn = $('btn-like');
    btn.classList.remove('pop');
    void btn.offsetWidth;
    if (on) btn.classList.add('pop');
  });

  /* ---------- volume + mute ---------- */
  var vol = $('vol'), muteBtn = $('btn-mute');
  var savedVol = 80, muted = false;
  var sv = lsGet('lofi-drift:volume');
  if (sv !== null && isFinite(Number(sv))) savedVol = Math.max(0, Math.min(100, Number(sv)));
  muted = lsGet('lofi-drift:muted') === '1';
  function applyVolume() {
    var v = Number(vol.value);
    try { audio.volume = muted ? 0 : v / 100; audio.muted = muted; } catch (e) {}
    vol.style.setProperty('--pct', v + '%');
    muteBtn.setAttribute('aria-pressed', muted || v === 0 ? 'true' : 'false');
    muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
    lsSet('lofi-drift:volume', String(v));
    lsSet('lofi-drift:muted', muted ? '1' : '0');
  }
  vol.value = String(savedVol);
  vol.addEventListener('input', function () { if (muted && Number(vol.value) > 0) muted = false; applyVolume(); });
  muteBtn.addEventListener('click', function () { muted = !muted; applyVolume(); });
  function nudgeVolume(delta) {
    var v = Math.max(0, Math.min(100, Number(vol.value) + delta));
    vol.value = String(v);
    if (muted && v > 0) muted = false;
    applyVolume();
  }
  applyVolume();

  /* ---------- keyboard / TV remote ---------- */
  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    var key = e.key || '';
    var code = e.keyCode || 0;
    var isEnter = key === 'Enter' || code === 13;
    var isSpace = key === ' ' || key === 'Spacebar' || code === 32;
    var isUp = key === 'ArrowUp' || code === 38;
    var isDown = key === 'ArrowDown' || code === 40;
    if ((isEnter || isSpace) && (tag === 'BUTTON' || tag === 'INPUT' || tag === 'A')) return; /* let focused control act */
    if (isSpace) { e.preventDefault(); togglePlay(); }
    else if (isUp) { e.preventDefault(); nudgeVolume(5); }
    else if (isDown) { e.preventDefault(); nudgeVolume(-5); }
  });

  /* ---------- trivia popover ---------- */
  var pop = $('trivia-pop'), infoBtn = $('info-btn');
  function setPop(open) {
    pop.hidden = !open;
    infoBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) { try { $('trivia-close').focus(); } catch (e) {} }
  }
  infoBtn.addEventListener('click', function () { setPop(pop.hidden); });
  $('trivia-close').addEventListener('click', function () { setPop(false); try { infoBtn.focus(); } catch (e) {} });
  document.addEventListener('keydown', function (e) { if ((e.key === 'Escape' || e.keyCode === 27) && !pop.hidden) setPop(false); });

  /* ---------- tips (honest: no payments wired) ---------- */
  var tipAmt = null;
  var pills = document.querySelectorAll('.pill');
  for (var pi = 0; pi < pills.length; pi++) {
    (function (b) {
      b.addEventListener('click', function () {
        tipAmt = b.getAttribute('data-amt');
        for (var j = 0; j < pills.length; j++) pills[j].setAttribute('aria-pressed', pills[j] === b ? 'true' : 'false');
      });
    })(pills[pi]);
  }
  $('send-tip').addEventListener('click', function () {
    var m = $('tip-msg');
    m.hidden = false;
    m.textContent = 'Tips are opening soon - thanks for the love!' + (tipAmt ? ' (\u00a3' + tipAmt + ' selected, nothing charged.)' : '');
  });

  /* ---------- shop rotation ---------- */
  var slides = document.querySelectorAll('#shop .slide');
  var slideIdx = 0;
  function showSlide(n) {
    for (var i = 0; i < slides.length; i++) slides[i].classList.toggle('is-active', i === n);
    document.getElementById('shop').setAttribute('data-active', String(n));
  }
  if (slides.length > 1) setInterval(function () { slideIdx = (slideIdx + 1) % slides.length; showSlide(slideIdx); }, 6000);
  showSlide(0);

  /* ---------- booth visualizer ---------- */
  var canvas = $('viz'), ctx = canvas.getContext ? canvas.getContext('2d') : null;
  var stage = $('stage'), svg = stage.querySelector('svg');
  var BARS = 56;
  var levels = [], peaks = [];
  for (var b = 0; b < BARS; b++) { levels.push(0); peaks.push(0); }
  var audioCtx = null, analyser = null, freq = null, analyserTried = false, analyserLive = false;
  var reduced = false;
  try { reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  function setupAnalyser() {
    if (analyserTried) return;
    analyserTried = true;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      var srcNode = audioCtx.createMediaElementSource(audio);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.78;
      srcNode.connect(analyser);
      analyser.connect(audioCtx.destination);
      freq = new Uint8Array(analyser.frequencyBinCount);
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { analyser = null; }
  }
  /* Only enable CORS analysis when the media host allows it; otherwise keep <audio> plain so playback never breaks. */
  function probeCors(url, cb) {
    var finished = false;
    function fin(ok) { if (finished) return; finished = true; cb(ok); }
    try {
      if (!window.fetch || !url) { fin(false); return; }
      setTimeout(function () { fin(false); }, 2500);
      window.fetch(url, { method: 'GET', headers: { Range: 'bytes=0-0' }, mode: 'cors' }).then(function (r) {
        fin(!!(r && (r.ok || r.status === 206)));
      }, function () { fin(false); /* CORS blocked: keep <audio> plain, use fallback animation */ });
    } catch (e) { fin(false); }
  }

  function fitScene() {
    if (!svg) return;
    var narrow = window.innerWidth <= 760;
    svg.setAttribute('preserveAspectRatio', narrow ? 'xMidYMid meet' : 'xMidYMid slice');
  }
  function placeCanvas() {
    if (!svg || !ctx) return;
    fitScene();
    var sr = stage.getBoundingClientRect();
    var r = svg.getBoundingClientRect();
    var vbW = 1000, vbH = 760;
    var scale = Math.max(r.width / vbW, r.height / vbH); /* slice */
    var offX = (r.width - vbW * scale) / 2, offY = (r.height - vbH * scale) / 2;
    var x0 = 196, x1 = 804, y0 = 622, y1 = 738;
    var left = r.left - sr.left + offX + x0 * scale;
    var top = r.top - sr.top + offY + y0 * scale;
    var w = (x1 - x0) * scale, h = (y1 - y0) * scale;
    canvas.style.left = left + 'px';
    canvas.style.top = top + 'px';
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', placeCanvas);

  function targetLevels(t, playing) {
    var out = [], i;
    if (playing && analyser && freq && audio.crossOrigin) {
      try {
        analyser.getByteFrequencyData(freq);
        var sum = 0;
        for (i = 0; i < freq.length; i++) sum += freq[i];
        if (sum > 0) analyserLive = true;
        if (analyserLive) {
          var usable = Math.floor(freq.length * 0.72);
          for (i = 0; i < BARS; i++) {
            var idx = Math.floor(Math.pow(i / BARS, 1.35) * usable);
            out.push(Math.min(1, freq[idx] / 230));
          }
          return out;
        }
      } catch (e) {}
    }
    var energy = playing ? 1 : 0.16;
    var beat = playing ? Math.pow(Math.max(0, Math.sin(t * Math.PI * 2 * 1.38)), 3) : 0;
    for (i = 0; i < BARS; i++) {
      var x = i / (BARS - 1);
      var shape = 0.55 + 0.45 * Math.sin(x * Math.PI);
      var n = 0.5 + 0.28 * Math.sin(t * 2.1 + i * 0.55) + 0.18 * Math.sin(t * 3.7 - i * 0.31) + 0.12 * Math.sin(t * 7.3 + i * 1.1);
      var bass = (1 - x) * beat * 0.55;
      var v = (n * 0.75 + bass) * shape * energy;
      if (!playing) v = 0.06 + 0.05 * Math.sin(t * 0.9 + i * 0.4);
      out.push(Math.max(0.03, Math.min(1, v)));
    }
    return out;
  }

  var spinAngle = 0, lastTs = 0;
  var spinL = svg ? svg.querySelector('.spin-l') : null;
  var spinR = svg ? svg.querySelector('.spin-r') : null;

  function frame(ts) {
    var now = typeof ts === 'number' ? ts : Date.now();
    var dt = lastTs ? Math.min(0.1, (now - lastTs) / 1000) : 0.016;
    lastTs = now;
    var t = now / 1000;
    var playing = !audio.paused && !audio.ended && !!audio.getAttribute('src') && wantPlay;

    if (playing && !reduced) spinAngle = (spinAngle + dt * 200) % 360;
    if (spinL) spinL.setAttribute('transform', 'rotate(' + spinAngle.toFixed(2) + ' 330 586)');
    if (spinR) spinR.setAttribute('transform', 'rotate(' + (-spinAngle).toFixed(2) + ' 670 586)');

    if (ctx) {
      var w = canvas.clientWidth, h = canvas.clientHeight;
      ctx.clearRect(0, 0, w, h);
      var tgt = targetLevels(t, playing);
      var gap = w / BARS;
      var bw = gap * 0.58;
      var mid = h * 0.52;
      for (var i = 0; i < BARS; i++) {
        var L = levels[i];
        L += (tgt[i] - L) * (tgt[i] > L ? 0.45 : 0.12);
        levels[i] = L;
        peaks[i] = Math.max(L, peaks[i] - dt * 0.35);
        var up = L * mid * 0.92;
        var dn = L * (h - mid) * 0.55;
        var x = i * gap + (gap - bw) / 2;
        var k = i / (BARS - 1);
        var rC = Math.round(255 - k * (255 - 61));
        var gC = Math.round(79 + k * (240 - 79));
        var bC = Math.round(216 + k * (255 - 216));
        var col = 'rgb(' + rC + ',' + gC + ',' + bC + ')';
        ctx.fillStyle = col;
        ctx.shadowColor = col;
        ctx.shadowBlur = 8;
        var rad = Math.min(bw / 2, 3);
        roundRect(ctx, x, mid - up, bw, up + dn, rad);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 0.75;
        ctx.fillRect(x, mid - peaks[i] * mid * 0.92 - 4, bw, 2);
        ctx.globalAlpha = 1;
      }
      /* reflection fade */
      ctx.globalCompositeOperation = 'destination-in';
      var g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(0.75, 'rgba(0,0,0,0.9)');
      g.addColorStop(1, 'rgba(0,0,0,0.25)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
    }
    raf(frame);
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) { c.roundRect(x, y, w, h, r); return; }
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }

  /* ---------- boot ---------- */
  placeCanvas();
  raf(frame);

  var pending = 2, libData = null;
  function done() {
    pending--;
    if (pending > 0) return;
    tracks = feedTracks(libData);
    if (!tracks.length) { $('np-artist').textContent = 'Feed unavailable'; return; }
    var h = head();
    renderNow(h.index);
    setPlayingUI(false);
    document.documentElement.setAttribute('data-feed-count', String(tracks.length));
    placeCanvas();
    setInterval(sync, 500);
  }
  getJson('catalog/library.json', function (err, d) { libData = err ? null : d; done(); });
  getJson('catalog/trivia.json', function (err, d) {
    var arr = (!err && d && d.artists) || [];
    for (var i = 0; i < arr.length; i++) trivia[arr[i].artist] = arr[i];
    done();
  });

  window.LOFI_DRIFT = {
    get tracks() { return tracks; },
    head: head,
    get index() { return currentIndex; },
    vizState: function () { return { analyser: !!analyser, analyserLive: analyserLive, crossOrigin: audio.crossOrigin || '', levels: levels.slice(0) }; },
    slide: function () { return slideIdx; }
  };
})();
