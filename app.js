'use strict';
// G&G Rack web player: audio engine, queue, library menu, controls.

(() => {
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked: fine */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  // Sign-in kept for this browser tab only (when "Keep me signed in" is off).
  const sess = {
    get(k, d) { try { const v = sessionStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
    del(k) { try { sessionStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };

  // ---------------------------------------------------------------------------------------------
  // state
  // ---------------------------------------------------------------------------------------------
  const S = {
    creds: store.get('gng.creds', null) || sess.get('gng.creds', null),
    queue: [], qi: -1, source: null, radio: null,
    vol: store.get('gng.vol', 0.9),
    skin: Math.min(store.get('gng.skin', 0), GNG_SKINS.length - 1),
    corsBad: {},     // host -> true when cross-origin audio reads are refused; kept for this page load only, so a fixed server works after a reload
    errRun: 0,
    shuffle: store.get('gng.shuffle', false),
    repeat: store.get('gng.repeat', 'off'),     // off, all or one
  };

  const rack = new Rack($('stage'));
  rack.setSkin(S.skin);
  const logo = new Image();
  logo.onload = () => rack.setLogo(logo);
  logo.src = 'logo.png';

  let toastTimer = 0;
  function toast(msg, ms = 4200) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }
  const hostOf = (u) => { try { return new URL(u).host; } catch (e) { return ''; } };

  // ---------------------------------------------------------------------------------------------
  // audio engine
  // ---------------------------------------------------------------------------------------------
  const Eng = {
    ctx: null, elC: null, elN: null, cur: null, gain: null, anL: null, anR: null, analyzer: null,
    bufL: new Float32Array(WINDOW), bufR: new Float32Array(WINDOW), ring: [], ls: null, track: null,
    scrobbled: false, nowSent: false,

    makeEls() {
      if (this.elN) return;
      this.elN = new Audio(); this.elN.preload = 'auto';
      this.elC = new Audio(); this.elC.preload = 'auto'; this.elC.crossOrigin = 'anonymous';
      for (const el of [this.elC, this.elN]) {
        el.addEventListener('playing', () => this.onPlaying(el));
        el.addEventListener('pause', () => { if (el === this.cur) rack.setPlaying(false), syncPlayBtn(); });
        el.addEventListener('ended', () => { if (el === this.cur) next(true); });
        el.addEventListener('error', () => this.onError(el));
        el.addEventListener('timeupdate', () => this.onTime(el));
        el.addEventListener('durationchange', () => { if (el === this.cur) updateSession(); });
      }
    },

    /** Created lazily: browsers only allow audio contexts after a click or key press. */
    ensureCtx() {
      this.makeEls();
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        const ctx = new AC({ latencyHint: 'playback' });
        const src = ctx.createMediaElementSource(this.elC);
        const split = ctx.createChannelSplitter(2);
        const up = ctx.createGain();                    // forces a stereo view of the signal so mono sources feed both sides, like the Android tap
        up.channelCount = 2; up.channelCountMode = 'explicit'; up.channelInterpretation = 'speakers';
        const anL = ctx.createAnalyser(), anR = ctx.createAnalyser();
        anL.fftSize = anR.fftSize = WINDOW; anL.smoothingTimeConstant = anR.smoothingTimeConstant = 0;
        const gain = ctx.createGain();
        src.connect(up); up.connect(split); split.connect(anL, 0); split.connect(anR, 1);   // analysis taps sit before the volume
        src.connect(gain); gain.connect(ctx.destination);
        this.ctx = ctx; this.gain = gain; this.anL = anL; this.anR = anR;
        this.analyzer = new Analyzer(ctx.sampleRate);
        ctx.onstatechange = () => { if (ctx.state !== 'running') this.wakeCtx(); };
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    },

    /** iOS suspends or "interrupts" the audio context when the page is hidden or the phone locks; the meters go dead until it is resumed. */
    wakeCtx() {
      const c = this.ctx;
      if (!c || c.state === 'running') return;
      try { const r = c.resume(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* needs a tap: the touch hook below retries */ }
    },

    corsAllowed(host) { return !S.corsBad[host]; },

    rgFor(track) { return track && typeof track.gainDb === 'number' ? Math.min(1, Math.pow(10, track.gainDb / 20)) : 1; },

    applyVolume() {
      const g = S.vol * this.rgFor(this.track);
      if (this.gain) this.gain.gain.value = g;
      if (this.elN) this.elN.volume = clamp(g, 0, 1);
      if (this.elC) this.elC.volume = 1;
    },

    /** urlFor(transcode) -> stream url. opts: {radio, track} */
    play(urlFor, opts) {
      this.ensureCtx();
      const probeUrl = urlFor(false);
      const host = hostOf(probeUrl);
      this.ls = {
        urlFor, host, radio: !!opts.radio, transcode: false, played: false, probing: false,
        mode: this.corsAllowed(host) || opts.radio ? 'cors' : 'plain',   // radio hosts are retried every time: a station's header can change
      };
      this.track = opts.track || null; this.scrobbled = false; this.nowSent = false; this.zeroSince = 0; this.silentMsg = false;
      this.attempt(0);
    },

    attempt(startAt) {
      const ls = this.ls;
      const el = ls.mode === 'cors' ? this.elC : this.elN;
      const other = el === this.elC ? this.elN : this.elC;
      other.pause(); other.removeAttribute('src'); other.load();
      this.cur = el;
      this.applyVolume();
      el.src = ls.urlFor(ls.transcode);
      if (startAt > 0) el.currentTime = startAt;
      const p = el.play();
      if (p && p.catch) p.catch((e) => {
        if (e && e.name === 'NotAllowedError') { rack.setPlaying(false); syncPlayBtn(); toast('Press play to start (the browser blocked autoplay)'); }
        // other rejections arrive through the element's error event
      });
    },

    onPlaying(el) {
      if (el !== this.cur) return;
      const ls = this.ls;
      ls.played = true; S.errRun = 0;
      if (el === this.elN && ls.probing) {
        ls.probing = false;
        if (ls.radio) {
          toast('This station plays, but it does not allow the spectrum. Stations choose that themselves; some others do allow it.', 9000);
        } else {
          S.corsBad[ls.host] = true;
          toast('Spectrum and meters are off for this server: it does not allow cross-origin audio. Reload the page after fixing the server.', 9000);
        }
      }
      rack.setPlaying(true); syncPlayBtn(); updateInfo(); updateSession();
      if (!this.nowSent && this.track && !ls.radio && S.creds) { this.nowSent = true; Subsonic.scrobble(S.creds, this.track.id, false); }
    },

    onError(el) {
      if (el !== this.cur || !el.getAttribute('src')) return;
      const ls = this.ls;
      if (ls.mode === 'cors' && !ls.played) {          // maybe the server refuses cross-origin reads: try plain playback
        ls.mode = 'plain'; ls.probing = true; this.attempt(0); return;
      }
      if (ls.mode === 'plain' && ls.probing && !ls.played) {   // plain playback failed too: a real error, do not blame CORS
        ls.probing = false; ls.mode = this.corsAllowed(ls.host) ? 'cors' : 'plain';
        if (!ls.transcode && !ls.radio) { ls.transcode = true; this.attempt(0); return; }
      } else if (!ls.played && !ls.transcode && !ls.radio) {
        ls.transcode = true; this.attempt(0); return;
      }
      S.errRun++;
      toast(ls.radio ? 'Cannot play this station' : 'Cannot play this track, skipping');
      if (!ls.radio && S.errRun < 4) setTimeout(() => next(true), 600);
      else { rack.setPlaying(false); syncPlayBtn(); }
    },

    onTime(el) {
      if (el !== this.cur) return;
      if (S.resumePos != null && isFinite(el.duration) && el.duration > 0) {
        try { el.currentTime = Math.min(S.resumePos, el.duration - 1); } catch (e) { /* ignore */ }
        S.resumePos = null;
      }
      saveLast(false);
      const dur = this.duration();
      if (!this.scrobbled && this.track && !this.ls.radio && S.creds && dur > 30 && el.currentTime >= Math.min(dur * 0.5, 240)) {
        this.scrobbled = true; Subsonic.scrobble(S.creds, this.track.id, true);
      }
    },

    pos() { return this.cur ? this.cur.currentTime * 1000 : 0; },
    duration() {
      const d = this.cur && this.cur.duration;
      if (d && isFinite(d)) return d;
      return this.track && this.track.duration ? this.track.duration : 0;
    },
    stop() { for (const el of [this.elC, this.elN]) if (el) { el.pause(); el.removeAttribute('src'); el.load(); } this.cur = null; },

    /** Radio only: some browsers (iOS Safari is suspected) play a live stream but hand the page all zeros. Say so instead of leaving a dead display. */
    watchSilence(now) {
      let peak = 0;
      for (let i = 0; i < this.bufL.length; i += 8) peak = Math.max(peak, Math.abs(this.bufL[i]), Math.abs(this.bufR[i]));
      if (peak > 0) { this.zeroSince = 0; if (this.silentMsg) { this.silentMsg = false; rack.setMessage(''); } return; }
      if (!this.zeroSince) this.zeroSince = now;
      if (!this.silentMsg && now - this.zeroSince > 6000) {
        this.silentMsg = true;
        const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        rack.setMessage(ios ? 'NO METERS ON LIVE RADIO · Safari on iPhone and iPad does not let pages analyze live streams. Songs work.'
          : 'NO AUDIO DATA · this browser plays the station but gives the page no audio to analyze');
      }
    },

    /** Analysis feed for the display: newest frame that is at least the output latency old. */
    provider(now) {
      const ok = this.ctx && this.cur === this.elC && !this.cur.paused && !this.cur.ended && this.ctx.state === 'running' && this.ls && this.ls.played;
      if (!ok) { this.ring.length = 0; return { live: false, frame: null }; }
      this.anL.getFloatTimeDomainData(this.bufL); this.anR.getFloatTimeDomainData(this.bufR);
      if (this.ls.radio) this.watchSilence(now);
      const f = this.analyzer.analyze(this.bufL, this.bufR);
      this.ring.push({ t: now, f });
      const lat = clamp(((this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0)) * 1000, 20, 400);
      let out = null;
      while (this.ring.length && this.ring[0].t <= now - lat) out = this.ring.shift().f;
      return { live: true, frame: out };
    },
  };
  rack.provider = (now) => Eng.provider(now);
  rack.getPos = () => Eng.pos();
  rack.getDur = () => Eng.duration() * 1000;

  // ---------------------------------------------------------------------------------------------
  // queue and transport
  // ---------------------------------------------------------------------------------------------
  const shuffled = (list) => { const t = list.slice(); for (let i = t.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [t[i], t[j]] = [t[j], t[i]]; } return t; };
  function playQueue(tracks, index, source) {
    if (!tracks.length) return;
    if (S.shuffle && tracks.length > 1) { const first = tracks[index]; tracks = [first, ...shuffled(tracks.filter((_, i) => i !== index))]; index = 0; }
    S.queue = tracks; S.qi = index; S.source = source || null; S.radio = null;
    startCurrent();
  }

  // ---- remember where we were: queue and position are kept in this browser and come back paused --------------
  let lastSaved = 0;
  function saveLast(force) {
    const now = Date.now();
    if (!force && now - lastSaved < 4000) return;
    if (S.radio || !S.queue.length || S.qi < 0) return;
    lastSaved = now;
    const from = Math.max(0, S.qi - 20), to = Math.min(S.queue.length, from + 300), cur = S.queue[S.qi];
    const pos = Eng.cur && !Eng.cur.paused || (Eng.cur && Eng.cur.currentTime > 0) ? Eng.cur.currentTime : (S.resumePos || 0);
    store.set('gng.last', {
      user: S.creds && S.creds.user, host: S.creds && S.creds.baseUrl, source: S.source, qi: S.qi - from, pos: Math.max(0, pos || 0),
      queue: S.queue.slice(from, to).map((t) => ({ id: t.id, title: t.title, artist: t.artist, album: t.album, coverArt: t.coverArt, suffix: t.suffix, albumId: t.albumId, duration: t.duration, gainDb: t.gainDb })),
      id: cur && cur.id,
    });
  }
  function restoreLast() {
    if (S.queue.length || S.radio || !S.creds) return;
    const l = store.get('gng.last', null);
    if (!l || !Array.isArray(l.queue) || !l.queue[l.qi]) return;
    if (l.host !== S.creds.baseUrl || l.user !== S.creds.user) return;
    S.queue = l.queue; S.qi = l.qi; S.source = l.source || null; S.resumePos = l.pos > 5 ? l.pos : null;
    const t = S.queue[S.qi];
    rack.setSource(S.source);
    rack.setTrack(t.title, t.artist, t.album, (t.suffix || '').toUpperCase());
    loadArt(t.coverArt);
    document.title = `${t.artist ? t.artist + ' – ' : ''}${t.title} · G&G Rack`;
  }
  async function playRandom() {
    if (!S.creds) return;
    toast('Picking random songs…');
    try {
      const list = await Subsonic.randomSongs(S.creds, 50);
      if (!list.length) { toast('No songs found in the library'); return; }
      S.resumePos = null; playQueue(list, 0, 'Random');
    } catch (e) { toast('Could not get random songs: ' + (e.message || e)); }
  }

  function startCurrent(keepResume) {
    const t = S.queue[S.qi];
    if (!t || !S.creds) return;
    if (!keepResume) S.resumePos = null;
    const c = S.creds;
    rack.setSource(S.source);
    rack.setTrack(t.title, t.artist, t.album, (t.suffix || '').toUpperCase());
    rack.setMessage('');
    loadArt(t.coverArt);
    Eng.play((tc) => Subsonic.streamUrl(c, t.id, tc), { track: t });
    document.title = `${t.artist ? t.artist + ' – ' : ''}${t.title} · G&G Rack`;
  }

  function playRadio(st) {
    if (!S.creds) return;
    S.radio = st; S.queue = []; S.qi = -1; S.source = null;
    rack.setSource(null);
    rack.setTrack(st.name, 'Live radio', '', 'LIVE');
    rack.setMessage('');
    rack.setArt(null);
    const url = location.protocol === 'https:' ? st.streamUrl.replace(/^http:\/\//i, 'https://') : st.streamUrl;   // an https page cannot play http audio in every browser
    Eng.play(() => url, { radio: true, track: null });
    document.title = `${st.name} · G&G Rack`;
  }

  let artSeq = 0;
  function loadArt(id) {
    const seq = ++artSeq;
    if (!id || !S.creds) { rack.setArt(null); return; }
    const img = new Image();
    img.onload = () => { if (seq === artSeq) rack.setArt(img); };
    img.onerror = () => { if (seq === artSeq) rack.setArt(null); };
    img.src = Subsonic.coverArtUrl(S.creds, id, 800);
  }

  function updateInfo() {
    const t = S.queue[S.qi];
    if (S.radio) {
      rack.setTrack(S.radio.name, 'Live radio', '', 'LIVE');
      rack.setMessage(Eng.cur === Eng.elN ? 'NO AUDIO DATA · this station blocks the spectrum (CORS)' : '');
      return;
    }
    if (!t) return;
    const info = Eng.ls && Eng.ls.transcode ? 'MP3 320 (transcoded)' : (t.suffix || '').toUpperCase();
    rack.setTrack(t.title, t.artist, t.album, info);
    rack.setMessage(Eng.cur === Eng.elN && S.corsBad[Eng.ls.host] ? 'NO AUDIO DATA · server blocks the spectrum (CORS)' : '');
  }

  function next(auto) {
    if (S.radio) return;
    if (auto && S.repeat === 'one' && S.queue[S.qi]) { startCurrent(); return; }
    if (S.qi + 1 < S.queue.length) { S.qi++; startCurrent(); }
    else if (S.repeat === 'all' && S.queue.length) { S.qi = 0; startCurrent(); }
    else if (auto) { rack.setPlaying(false); syncPlayBtn(); }
  }
  function prev() {
    if (S.radio) return;
    if (Eng.pos() > 3000 || S.qi === 0) { if (Eng.cur) Eng.cur.currentTime = 0; return; }
    S.qi--; startCurrent();
  }
  function toggle() {
    if (!Eng.cur || !Eng.cur.getAttribute('src')) {
      if (S.queue.length) startCurrent(true);
      else playRandom();
      return;
    }
    Eng.ensureCtx();
    if (Eng.cur.paused) Eng.cur.play().catch(() => {}); else Eng.cur.pause();
  }
  function seekBy(sec) { if (Eng.cur && !S.radio && isFinite(Eng.cur.duration)) Eng.cur.currentTime = clamp(Eng.cur.currentTime + sec, 0, Eng.cur.duration); }
  function setVol(v) { S.vol = clamp(v, 0, 1); $('vol').value = S.vol; store.set('gng.vol', S.vol); Eng.applyVolume(); }
  function syncPlayBtn() { const p = Eng.cur && !Eng.cur.paused; $('bPlay').innerHTML = p ? '&#9208;' : '&#9654;'; $('dPlay').innerHTML = p ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>'; }

  function updateSession() {
    if (!('mediaSession' in navigator)) return;
    const t = S.queue[S.qi];
    try {
      navigator.mediaSession.metadata = new MediaMetadata(S.radio
        ? { title: S.radio.name, artist: 'Live radio' }
        : t ? { title: t.title, artist: t.artist, album: t.album } : {});
    } catch (e) { /* unsupported fields */ }
  }
  if ('mediaSession' in navigator) {
    const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) { /* unsupported */ } };
    h('play', () => toggle()); h('pause', () => toggle());
    h('previoustrack', prev); h('nexttrack', () => next(false));
    h('seekto', (d) => { if (Eng.cur && d.seekTime != null) Eng.cur.currentTime = d.seekTime; });
  }

  // ---------------------------------------------------------------------------------------------
  // library menu
  // ---------------------------------------------------------------------------------------------
  const TABS = [
    ['Playlists', async (c) => (await Subsonic.playlists(c)).map((p) => ({
      main: p.name, sub: `${p.songCount} songs${p.owner ? ' · ' + p.owner : ''}`,
      go: () => openTracks(p.name, () => Subsonic.playlistTracks(c, p.id), p.name),
    }))],
    ['Albums', async (c) => albumItems(await Subsonic.albums(c))],
    ['Recent', async (c) => albumItems(await Subsonic.albumList(c, 'recent'))],
    ['Newest', async (c) => albumItems(await Subsonic.albumList(c, 'newest'))],
    ['Frequent', async (c) => albumItems(await Subsonic.albumList(c, 'frequent'))],
    ['Random', async (c) => albumItems(await Subsonic.albumList(c, 'random'))],
    ['Artists', async (c) => (await Subsonic.artists(c)).map((a) => ({
      main: a.name, sub: `${a.albumCount} albums`,
      go: async () => pushView(a.name, async () => albumItems(await Subsonic.artistAlbums(c, a.id))),
    }))],
    ['Queue', async () => S.queue.length
      ? S.queue.map((t, i) => ({ num: i + 1, main: t.title, sub: i === S.qi ? 'playing now' : t.artist, go: () => { S.qi = i; S.radio = null; startCurrent(); closeMenu(); } }))
      : [{ msg: S.radio ? 'Radio is playing, so there is no queue.' : 'The queue is empty. Pick something from Playlists or Albums.' }]],
    ['Radio', async (c) => {
      const r = await Subsonic.radios(c);
      return r.length ? r.map((s) => ({ main: s.name, sub: 'live', go: () => { playRadio(s); closeMenu(); } }))
                      : [{ msg: 'No internet radio stations are saved on this server.' }];
    }],
  ];

  let views = [];       // stack of {title, load, items, tracks, source}
  let curTab = 0;
  const albumItems = (list) => list.map((a) => ({
    main: a.name, sub: a.artist,
    go: () => openTracks(a.name, () => Subsonic.albumTracks(S.creds, a.id), null),
  }));

  function openTracks(title, loader, source) {
    pushView(title, async () => {
      const tracks = await loader();
      const v = views[views.length - 1];
      v.tracks = tracks; v.source = source;
      return tracks.map((t, i) => ({
        num: i + 1, main: t.title, sub: t.artist,
        go: () => { playQueue(tracks, i, source); },
      }));
    });
  }

  function pushView(title, load) { views.push({ title, load, items: null, tracks: null }); renderView(); }

  async function renderView() {
    const v = views[views.length - 1];
    $('mTitle').textContent = v.title;
    $('mBack').classList.toggle('hidden', views.length < 2);
    $('actions').classList.add('hidden');
    $('q').value = '';
    const ul = $('list');
    if (!v.items) {
      ul.innerHTML = '<li class="msg">Loading…</li>';
      try { v.items = await v.load(); }
      catch (e) {
        ul.innerHTML = '';
        const li = document.createElement('li'); li.className = 'msg'; li.textContent = (e && e.message) || 'Could not load this list';
        const b = document.createElement('button'); b.textContent = 'Retry'; b.onclick = () => { v.items = null; renderView(); };
        li.append(b); ul.append(li); return;
      }
      if (views[views.length - 1] !== v) return;     // user navigated away while loading
    }
    $('actions').classList.toggle('hidden', !v.tracks || !v.tracks.length);
    drawList(v.items, '');
  }

  function drawList(items, filter) {
    const ul = $('list'); ul.innerHTML = '';
    const f = filter.trim().toLowerCase();
    let shown = 0;
    const frag = document.createDocumentFragment();
    for (const it of items) {
      const li = document.createElement('li');
      if (it.header) { li.className = 'hdr'; li.textContent = it.header; frag.append(li); continue; }
      if (it.msg) { li.className = 'msg'; li.textContent = it.msg; frag.append(li); continue; }
      if (f && !(`${it.main} ${it.sub || ''}`.toLowerCase().includes(f))) continue;
      li.tabIndex = 0; li.setAttribute('role', 'button');
      if (it.num != null) { const n = document.createElement('span'); n.className = 'num'; n.textContent = it.num; li.append(n); }
      const m = document.createElement('span'); m.className = 'main'; m.textContent = it.main; li.append(m);
      if (it.sub) { const s = document.createElement('span'); s.className = 'sub'; s.textContent = it.sub; li.append(s); }
      const go = () => { try { const r = it.go(); if (r && r.catch) r.catch((e) => toast(e.message || 'Failed')); } catch (e) { toast(e.message || 'Failed'); } };
      li.onclick = go; li.onkeydown = (e) => { if (e.key === 'Enter') go(); };
      frag.append(li); shown++;
    }
    ul.append(frag);
    if (!shown && f) { const li = document.createElement('li'); li.className = 'msg'; li.textContent = 'No match here. Press Enter to search the whole library.'; ul.append(li); }
  }

  function buildTabs() {
    const box = $('tabs'); box.innerHTML = '';
    TABS.forEach(([name], i) => {
      const b = document.createElement('button'); b.textContent = name; b.className = i === curTab ? 'on' : '';
      b.onclick = () => selectTab(i); box.append(b);
    });
  }
  function selectTab(i) {
    curTab = i; buildTabs();
    views = []; pushView(TABS[i][0], () => TABS[i][1](S.creds));
  }

  async function globalSearch(q) {
    if (!q.trim()) return;
    pushView(`Search: ${q.trim()}`, async () => {
      const r = await Subsonic.searchAll(S.creds, q.trim());
      const out = [];
      if (r.songs.length) { out.push({ header: 'Songs' }); r.songs.forEach((t, i) => out.push({ main: t.title, sub: `${t.artist}${t.album ? ' · ' + t.album : ''}`, go: () => playQueue(r.songs, i, null) })); }
      if (r.albums.length) { out.push({ header: 'Albums' }); out.push(...albumItems(r.albums)); }
      if (r.artists.length) {
        out.push({ header: 'Artists' });
        r.artists.forEach((a) => out.push({ main: a.name, sub: `${a.albumCount} albums`, go: () => pushView(a.name, async () => albumItems(await Subsonic.artistAlbums(S.creds, a.id))) }));
      }
      return out.length ? out : [{ msg: 'Nothing found.' }];
    });
  }

  function openMenu() { if (!S.creds) return; $('menu').classList.add('open'); if (!views.length) selectTab(curTab); }
  function closeMenu() { $('menu').classList.remove('open'); }
  const menuOpen = () => $('menu').classList.contains('open');

  // ---------------------------------------------------------------------------------------------
  // sign-in
  // ---------------------------------------------------------------------------------------------
  function showLogin(msg) {
    $('login').classList.remove('hidden'); $('lErr').textContent = msg || '';
    if (S.creds) $('lBase').value = S.creds.baseUrl;
    $('lPass').value = ''; (($('lBase').value ? $('lUser') : $('lBase'))).focus();
  }
  function afterLogin() {
    $('login').classList.add('hidden');
    $('who').textContent = `${S.creds.user} @ ${hostOf(S.creds.baseUrl)}`;
    $('ver').textContent = 'v' + (window.GNG_WEB_VERSION || '?');
    views = []; buildTabs(); restoreLast();
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || $('loginForm').querySelector('button.go'); btn.disabled = true; $('lErr').textContent = '';
    try {
      const c = Subsonic.makeCreds($('lBase').value, $('lUser').value, $('lPass').value);
      await Subsonic.ping(c);
      S.creds = c;
      if ($('lRemember').checked) { store.set('gng.creds', c); sess.del('gng.creds'); }
      else { sess.set('gng.creds', c); store.del('gng.creds'); }
      Eng.ensureCtx();                      // this click is the user gesture the browser needs for audio
      $('lPass').value = ''; afterLogin(); openMenu();
    } catch (err) {
      $('lErr').textContent = (err && err.message) || 'Could not sign in';
    } finally { btn.disabled = false; }
  });

  $('fOut').onclick = () => {
    Eng.stop(); rack.setPlaying(false); syncPlayBtn(); S.queue = []; S.qi = -1; S.radio = null;
    rack.setTrack('', '', '', ''); rack.setArt(null); rack.setSource(null);
    S.creds = null; store.del('gng.creds'); sess.del('gng.creds'); views = []; closeMenu(); showLogin('');
  };
  store.del('gng.corsBad');
  store.del('gng.corsBad');   // flag saved by older versions

  // ---------------------------------------------------------------------------------------------
  // controls
  // ---------------------------------------------------------------------------------------------
  const sel = $('skin');
  GNG_SKINS.forEach((s, i) => { const o = document.createElement('option'); o.value = i; o.textContent = s.name; sel.append(o); });
  sel.value = S.skin;
  function applySkin(i) {
    S.skin = (i + GNG_SKINS.length) % GNG_SKINS.length; sel.value = S.skin; store.set('gng.skin', S.skin);
    rack.setSkin(S.skin);
    const st = GNG_SKINS[S.skin];
    const hex = (c) => '#' + (c & 0xFFFFFF).toString(16).padStart(6, '0');
    document.documentElement.style.setProperty('--bg', hex(st.stage.background));
    document.documentElement.style.setProperty('--fg', hex(st.stage.title));
    document.documentElement.style.setProperty('--dim', hex(st.stage.status));
    document.documentElement.style.setProperty('--accent', hex(st.palette.progress));
  }
  sel.onchange = () => applySkin(+sel.value);
  applySkin(S.skin);

  $('bMenu').onclick = () => (menuOpen() ? closeMenu() : openMenu());
  $('mClose').onclick = closeMenu;
  $('mBack').onclick = () => { if (views.length > 1) { views.pop(); renderView(); } };
  $('bPlay').onclick = $('dPlay').onclick = toggle; $('bNext').onclick = $('dNext').onclick = () => next(false); $('bPrev').onclick = $('dPrev').onclick = prev;
  $('vol').value = S.vol; $('vol').oninput = (e) => setVol(+e.target.value);
  $('bFull').onclick = toggleFull;
  $('aPlay').onclick = () => { const v = views[views.length - 1]; if (v && v.tracks) playQueue(v.tracks, 0, v.source); };
  function syncModes() {
    $('bShuf').classList.toggle('on', S.shuffle);
    $('bRep').classList.toggle('on', S.repeat !== 'off');
    $('bRep').innerHTML = S.repeat === 'one' ? '&#128258;' : '&#128257;';
    $('bShuf').title = S.shuffle ? 'Shuffle is on (H)' : 'Shuffle is off (H)';
    $('bRep').title = 'Repeat: ' + S.repeat + ' (R)';
  }
  function setShuffle(on) {
    S.shuffle = on; store.set('gng.shuffle', on); syncModes();
    if (on && S.queue.length > 1 && !S.radio) {      // shuffle what is left after the current track
      const cur = S.queue.slice(0, S.qi + 1), rest = S.queue.slice(S.qi + 1);
      S.queue = [...cur, ...shuffled(rest)];
    }
  }
  function cycleRepeat() { S.repeat = S.repeat === 'off' ? 'all' : S.repeat === 'all' ? 'one' : 'off'; store.set('gng.repeat', S.repeat); syncModes(); toast('Repeat: ' + S.repeat); }
  $('bShuf').onclick = () => setShuffle(!S.shuffle);
  $('bRep').onclick = cycleRepeat;
  syncModes();
  $('aShuffle').onclick = () => {
    const v = views[views.length - 1]; if (!v || !v.tracks) return;
    setShuffle(true); playQueue(v.tracks, Math.floor(Math.random() * v.tracks.length), v.source);
  };
  $('q').addEventListener('input', () => { const v = views[views.length - 1]; if (v && v.items) drawList(v.items, $('q').value); });
  $('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { globalSearch($('q').value); } });

  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {});
  }

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range';
    if (e.key === 'Escape') { if (menuOpen()) closeMenu(); return; }
    if (typing || !$('login').classList.contains('hidden')) return;
    const k = e.key.toLowerCase();
    if (e.key === ' ') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowRight') seekBy(10);
    else if (e.key === 'ArrowLeft') seekBy(-10);
    else if (e.key === 'ArrowUp') { e.preventDefault(); setVol(S.vol + 0.05); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setVol(S.vol - 0.05); }
    else if (k === 'h') setShuffle(!S.shuffle);
    else if (k === 'r') cycleRepeat();
    else if (k === 'n') next(false);
    else if (k === 'p') prev();
    else if (k === 'm') (menuOpen() ? closeMenu() : openMenu());
    else if (k === 's') applySkin(S.skin + (e.shiftKey ? -1 : 1));
    else if (k === 'f') toggleFull();
  });

  $('stage').addEventListener('click', (e) => {
    const r = $('stage').getBoundingClientRect();
    const f = rack.hitProgress(e.clientX - r.left, e.clientY - r.top);
    if (f != null && Eng.cur && !S.radio && isFinite(Eng.cur.duration)) Eng.cur.currentTime = f * Eng.cur.duration;
  });

  // controls hide after a few idle seconds, like a player
  let idleT = 0;
  const wake = () => { document.body.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => { if (!menuOpen()) document.body.classList.add('idle'); }, 3500); };
  ['mousemove', 'mousedown', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, wake, { passive: true }));
  wake();

  window.addEventListener('resize', () => { rack.resize(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveLast(true); else { rack.resize(); Eng.wakeCtx(); } });
  window.addEventListener('pageshow', () => Eng.wakeCtx());
  window.addEventListener('pagehide', () => saveLast(true));
  window.addEventListener('focus', () => Eng.wakeCtx());
  // iOS only lets a resume succeed inside a tap, so any touch or key also retries it
  ['touchend', 'pointerdown', 'click', 'keydown'].forEach((ev) => document.addEventListener(ev, () => Eng.wakeCtx(), { passive: true }));

  // ---------------------------------------------------------------------------------------------
  // start
  // ---------------------------------------------------------------------------------------------
  rack.setTrack('', '', '', '');
  rack.setMessage('');
  rack.start();
  if (S.creds) afterLogin(); else showLogin('');

  // test hook (harmless in normal use)
  window.__gng = { S, Eng, rack, playQueue, applySkin };
})();
