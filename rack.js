'use strict';
// Rack Display: canvas port of RackView.kt plus the analysis of Audio.kt (TapProcessor).
// All geometry is computed in device pixels on a centred 16:9 stage, with the same fractions as the Android view.

const BANDS = 48;
const WINDOW = 1024;
const HOP = 512;

const FONT = 'Roboto, "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
const FONT_COND = '"Roboto Condensed", "Arial Narrow", "Bahnschrift Condensed", Arial, sans-serif';

const SWEEP_DEG = 42;
const ATTACK_S = 0.065;
const RELEASE_S = 0.38;
/** Printed "0" corresponds to this short-term RMS level in dBFS. Arbitrary, NOT a calibration (same as the Android app). */
const REF_DBFS = 11.5;
const AMP_GAIN = Math.pow(10, (REF_DBFS - 3) / 20);
const MAJOR_DB = [-20, -10, -7, -5, -3, -1, 0, 3];
const MAJOR_LABEL = ['-20', '-10', '-7', '-5', '-3', '-1', '0', '+3'];
const MINOR_DB = [-15, -9, -8, -6, -4, -2, 1, 2];
const HOUSING_ASPECT = 2.5;
const LADDER_DB = [-30, -24, -20, -18, -16, -14, -12, -10, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3];
const LADDER_LABEL_DB = [3, 0, -3, -10, -20];

const scaleAngle = (db) => -SWEEP_DEG + 2 * SWEEP_DEG * Math.pow(10, (db - 3) / 20);
const ladderPos = (db) => Math.pow(10, (db - 3) / 20);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** 0xAARRGGBB -> css colour; aOverride (0..255) replaces the colour's own alpha. */
function css(c, aOverride) {
  const a = (aOverride === undefined ? (c >>> 24) & 255 : clamp(aOverride, 0, 255)) / 255;
  return `rgba(${(c >>> 16) & 255},${(c >>> 8) & 255},${c & 255},${a.toFixed(4)})`;
}
function blend(a, b, t) {
  const ch = (x, s) => (x >>> s) & 255;
  const mix = (s) => clamp(Math.trunc(ch(a, s) + (ch(b, s) - ch(a, s)) * t), 0, 255);
  return ((0xFF << 24) | (mix(16) << 16) | (mix(8) << 8) | mix(0)) >>> 0;
}

// ---------------------------------------------------------------------------------------------
// Analysis: per-channel RMS and 48 log-spaced band levels (0..1) from two PCM windows.
// ---------------------------------------------------------------------------------------------
class Analyzer {
  constructor(rate) {
    this.rate = rate;
    const n = WINDOW;
    this.cosT = new Float32Array(n / 2);
    this.sinT = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) { this.cosT[i] = Math.cos((2 * Math.PI * i) / n); this.sinT[i] = -Math.sin((2 * Math.PI * i) / n); }
    this.rev = new Int32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); this.rev[i] = r; }
    this.win = new Float32Array(n);
    for (let i = 0; i < n; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    this.re = new Float32Array(n); this.im = new Float32Array(n); this.mag = new Float32Array(n / 2 + 1);
    const fMin = 50, fMax = Math.min(16000, rate * 0.45), ratio = fMax / fMin;
    this.lo = new Int32Array(BANDS); this.hi = new Int32Array(BANDS);
    this.center = new Float32Array(BANDS); this.tilt = new Float32Array(BANDS);
    for (let i = 0; i < BANDS; i++) {
      const f0 = fMin * Math.pow(ratio, i / BANDS), f1 = fMin * Math.pow(ratio, (i + 1) / BANDS), fc = Math.sqrt(f0 * f1);
      this.lo[i] = Math.max(1, Math.floor((f0 * n) / rate));
      this.hi[i] = Math.max(this.lo[i], Math.floor((f1 * n) / rate));
      this.center[i] = (fc * n) / rate;
      this.tilt[i] = 3 * Math.log2(fc / 1000);   // +3 dB/octave so treble is not permanently dead
    }
  }

  fft() {
    const n = WINDOW, re = this.re, im = this.im;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        let k = 0;
        for (let j = i; j < i + half; j++) {
          const wr = this.cosT[k], wi = this.sinT[k];
          const xr = re[j + half] * wr - im[j + half] * wi;
          const xi = re[j + half] * wi + im[j + half] * wr;
          re[j + half] = re[j] - xr; im[j + half] = im[j] - xi;
          re[j] += xr; im[j] += xi;
          k += step;
        }
      }
    }
  }

  /** l, r: Float32Array(WINDOW) newest samples. Returns {bands, rmsL, rmsR}. */
  analyze(l, r) {
    const n = WINDOW;
    for (let i = 0; i < n; i++) { this.re[i] = 0.5 * (l[i] + r[i]) * this.win[i]; this.im[i] = 0; }
    this.fft();
    const scale = 4 / n;                           // full-scale sine with a Hann window gives |X| = A*N/4
    for (let k = 0; k <= n / 2; k++) this.mag[k] = Math.sqrt(this.re[k] * this.re[k] + this.im[k] * this.im[k]) * scale;
    const bands = new Float32Array(BANDS);
    for (let i = 0; i < BANDS; i++) {
      let m = 0;
      for (let k = this.lo[i]; k <= this.hi[i]; k++) m = Math.max(m, this.mag[k]);
      const pos = this.center[i];
      const lo = clamp(Math.floor(pos), 0, n / 2 - 1), frac = pos - lo;
      m = Math.max(m, this.mag[lo] * (1 - frac) + this.mag[lo + 1] * frac);
      const db = 20 * Math.log10(m + 1e-9) + this.tilt[i];
      bands[i] = clamp((db + 78) / 58, 0, 1);
    }
    let sl = 0, sr = 0;
    for (let i = n - HOP; i < n; i++) { sl += l[i] * l[i]; sr += r[i] * r[i]; }
    return { bands, rmsL: Math.sqrt(sl / HOP), rmsR: Math.sqrt(sr / HOP) };
  }
}

// ---------------------------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------------------------
class Rack {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.skinDef = GNG_SKINS[0];
    this.title = ''; this.artist = ''; this.album = ''; this.info = '';
    this.source = null; this.sourceLines = []; this.message = '';
    this.art = null; this.logo = null; this.playing = false;
    this.getPos = () => 0; this.getDur = () => 0;
    this.provider = null;                 // (nowMs) => {live, frame|null}
    this.bars = new Float32Array(BANDS); this.peaks = new Float32Array(BANDS);
    this.hold = new Float32Array(BANDS); this.target = new Float32Array(BANDS);
    this.vuL = 0; this.vuR = 0; this.tgtL = 0; this.tgtR = 0;
    this.live = false; this.idleAmt = 0; this.running = false; this.lastMs = 0;
    this.bandColors = [];
    this.dpr = 1; this.cw = 0; this.ch = 0; this.ox = 0; this.oy = 0; this.w = 0; this.h = 0;
    this.titleDraw = ''; this.artistDraw = ''; this.albumDraw = '';
    this.resize();
  }

  // ---- state setters --------------------------------------------------------------------------
  setSkin(i) { this.skinDef = GNG_SKINS[i]; this.rebuild(); }
  setTrack(t, a, al, i) { this.title = t; this.artist = a; this.album = al; this.info = i; this.layoutText(); }
  setSource(s) { this.source = s && s.trim() ? s.trim() : null; this.layoutSource(); }
  setArt(img) { this.art = img; }
  setLogo(img) { this.logo = img; }
  setPlaying(p) { this.playing = p; }
  setMessage(m) { this.message = m; }

  // ---- loop -----------------------------------------------------------------------------------
  start() {
    if (this.running) return;
    this.running = true; this.lastMs = 0;
    const tick = (t) => {
      if (!this.running) return;
      requestAnimationFrame(tick);
      if (this.lastMs && t - this.lastMs < 30) return;      // ~30 fps cap, like the Android view
      const dt = this.lastMs ? Math.min(0.1, (t - this.lastMs) / 1000) : 0.033;
      this.lastMs = t;
      this.step(dt);
      this.draw();
    };
    requestAnimationFrame(tick);
  }
  stop() { this.running = false; }

  step(dt) {
    const p = this.provider ? this.provider(performance.now()) : { live: false, frame: null };
    this.live = p.live;
    if (p.frame) {
      this.target.set(p.frame.bands);
      this.tgtL = clamp(p.frame.rmsL * AMP_GAIN, 0, 1);
      this.tgtR = clamp(p.frame.rmsR * AMP_GAIN, 0, 1);
    } else if (!this.live) {
      this.target.fill(0); this.tgtL = 0; this.tgtR = 0;
    }
    for (let i = 0; i < BANDS; i++) {
      const t = this.target[i];
      let b = this.bars[i];
      b = t > b ? b + (t - b) * Math.min(1, dt * 14) : Math.max(t, b - dt * 1.6);
      this.bars[i] = b;
      if (b >= this.peaks[i]) { this.peaks[i] = b; this.hold[i] = 0.45; }
      else if (this.hold[i] > 0) this.hold[i] -= dt;
      else this.peaks[i] = Math.max(b, this.peaks[i] - dt * 0.5);
    }
    this.idleAmt += ((this.live ? 0 : 1) - this.idleAmt) * Math.min(1, dt * 3);
    this.vuL += (this.tgtL - this.vuL) * (1 - Math.exp(-dt / (this.tgtL > this.vuL ? ATTACK_S : RELEASE_S)));
    this.vuR += (this.tgtR - this.vuR) * (1 - Math.exp(-dt / (this.tgtR > this.vuR ? ATTACK_S : RELEASE_S)));
  }

  // ---- layout ---------------------------------------------------------------------------------
  resize() {
    this.dpr = window.devicePixelRatio || 1;
    this.cw = Math.max(2, Math.round(this.cv.clientWidth * this.dpr));
    this.ch = Math.max(2, Math.round(this.cv.clientHeight * this.dpr));
    this.cv.width = this.cw; this.cv.height = this.ch;
    // landscape keeps the 16:9 stage; a tall screen (phone held upright) gets a taller stage so the spectrum and art use the height
    this.portrait = this.cw / this.ch < 0.8;
    this.w = this.portrait ? this.cw : Math.min(this.cw, Math.floor((this.ch * 16) / 9));
    this.h = this.portrait ? Math.min(this.ch, Math.floor(this.w * 1.8)) : Math.floor((this.w * 9) / 16);
    this.u = Math.min(this.h, (this.w * 9) / 16);   // type and line sizes scale from the 16:9 equivalent
    this.ox = Math.floor((this.cw - this.w) / 2); this.oy = Math.floor((this.ch - this.h) / 2);
    this.layout();
  }

  layout() {
    const w = this.w, h = this.h, st = this.skinDef.stage, sk = this.skinDef.meter;
    const u = this.u, artSize = this.portrait ? Math.min(h * st.artFraction, w * 0.34) : h * st.artFraction;
    const artTop = h * (0.085 + 0.425 / 2) - artSize / 2;
    this.artRect = { l: w / 2 - artSize / 2, t: artTop, r: w / 2 + artSize / 2, b: artTop + artSize };
    const housW = w * 0.315, housH = Math.min(housW / HOUSING_ASPECT, h * 0.36);
    const top = (this.artRect.t + this.artRect.b) / 2 - housH / 2, edge = w * 0.022;
    this.leftRect = { l: edge, t: top, r: edge + housW, b: top + housH };
    this.rightRect = { l: w - edge - housW, t: top, r: w - edge, b: top + housH };
    for (const r of [this.leftRect, this.rightRect, this.artRect]) { r.l = Math.round(r.l); r.t = Math.round(r.t); r.r = Math.round(r.r); r.b = Math.round(r.b); }
    if (sk.ladder) {
      const pw = Math.round(w * 0.17), ph = Math.round(h * 0.38), pt = Math.round(h * 0.14), pl = Math.round(w * 0.06);
      this.leftRect = { l: pl, t: pt, r: pl + pw, b: pt + ph };
      this.rightRect = { l: w - pl - pw, t: pt, r: w - pl, b: pt + ph };
    }
    if (this.portrait) {
      // upright phone: the two meters side by side on top, art under them (ladder skins keep art between two tall panels), then the text and a tall spectrum
      const as = Math.round(w * (sk.ladder ? 0.30 : 0.46)), at = Math.round(h * 0.105);
      this.artRect = { l: Math.round(w / 2 - as / 2), t: at, r: Math.round(w / 2 + as / 2), b: at + as };
      if (sk.ladder) {
        const pw = Math.round(w * 0.32), ph = Math.round(as * 1.05), pl = Math.round(w * 0.02);
        this.leftRect = { l: pl, t: at, r: pl + pw, b: at + ph };
        this.rightRect = { l: w - pl - pw, t: at, r: w - pl, b: at + ph };
        this.meterBottom = at + ph;
      } else {
        const mw = Math.round(w * 0.47), mh = Math.round(Math.min(mw / HOUSING_ASPECT, h * 0.2)), mt = Math.round(h * 0.125), gap = Math.round(w * 0.02);
        this.leftRect = { l: gap, t: mt, r: gap + mw, b: mt + mh };
        this.rightRect = { l: w - gap - mw, t: mt, r: w - gap, b: mt + mh };
        this.meterBottom = mt + mh;
        // meters first, album art centred under them
        const at2 = this.meterBottom + Math.round(h * 0.03);
        this.artRect = { l: Math.round(w / 2 - as / 2), t: at2, r: Math.round(w / 2 + as / 2), b: at2 + as };
        this.meterH = mh;
      }
    }
    this.spec = { l: w * 0.06, t: h * st.spectrumTop, r: w * 0.94, b: h * 0.935 };
    this.sz = { title: u * 0.056 * (this.portrait ? 1.5 : 1), artist: u * 0.042 * (this.portrait ? 1.5 : 1), album: u * 0.034 * (this.portrait ? 1.5 : 1), small: u * 0.024 * (this.portrait ? 1.6 : 1), letter: (this.portrait && this.meterH ? this.meterH : housH) * 0.085 };
    const k = this.portrait ? 1.5 : 1;
    this.titleY = (this.portrait ? Math.max(this.artRect.b, this.meterBottom) + h * 0.015 : this.artRect.b) + u * 0.056 * k;
    this.artistY = this.titleY + u * 0.050 * k;
    this.albumY = this.artistY + u * 0.040 * k;
    this.messageY = this.albumY + u * 0.045 * k;
    if (this.portrait) this.spec.t = Math.max(this.spec.t, this.albumY + h * 0.07);
    this.capH = Math.max(2, h * 0.0026);
    const led = this.skinDef.palette.led;
    this.bandColors = led ? Array.from({ length: BANDS }, (_, i) => this.rampColor(led, i / (BANDS - 1))) : [];
    const c = this.ctx;
    this.barGrad = c.createLinearGradient(0, this.spec.t, 0, this.spec.b);
    const pc = this.skinDef.palette;
    pc.barColors.forEach((col, i) => this.barGrad.addColorStop(pc.barStops[i], css(col)));
    this.buildBitmaps();
    this.layoutText();
  }

  rampColor(led, t) {
    const s = led.rampStops, c = led.rampColors;
    if (t <= s[0]) return c[0];
    for (let k = 1; k < s.length; k++) if (t <= s[k]) return blend(c[k - 1], c[k], (t - s[k - 1]) / (s[k] - s[k - 1]));
    return c[c.length - 1];
  }

  rebuild() { this.layout(); }

  font(weight, px, fam = FONT) { return `${weight} ${px}px ${fam}`; }
  measure(font, text, spacingEm = 0) {
    const c = this.ctx; c.save(); c.font = font; c.letterSpacing = `${spacingEm * parseFloat(font.split('px')[0].split(' ').pop())}px`;
    const m = c.measureText(text).width; c.restore(); return m;
  }
  ellipsize(text, font, maxW) {
    if (this.measure(font, text) <= maxW) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.measure(font, text.slice(0, mid) + '…') <= maxW) lo = mid; else hi = mid - 1; }
    return text.slice(0, lo).trimEnd() + '…';
  }

  layoutText() {
    const maxW = this.w * (this.portrait ? 0.9 : 0.46);
    if (maxW <= 0) return;
    this.titleDraw = this.ellipsize(this.title, this.font(500, this.sz.title), maxW);
    this.artistDraw = this.ellipsize(this.artist, this.font(400, this.sz.artist), maxW);
    this.albumDraw = this.ellipsize(this.album, this.font(400, this.sz.album), maxW);
    this.layoutSource();
  }

  /** Top-centre playlist name, wrapped on word boundaries onto the second row, ellipsis if still too long. */
  layoutSource() {
    const s = this.source, w = this.w;
    if (!s || w <= 0) { this.sourceLines = []; return; }
    const f = this.font(400, this.sz.small), fu = this.font(400, this.sz.small);
    const leftEnd = w * 0.04 + Math.max(this.measure(f, 'G&G RACK · ' + this.skinDef.name.toUpperCase()), this.measure(f, 'MP3 320 (transcoded)'));
    const rightStart = w * 0.96 - Math.max(this.measure(fu, 'SOLO.TO/GUITARSANDGEARS', 0.05), this.measure(f, 'PLAYING'));
    const half = Math.min(w / 2 - leftEnd, rightStart - w / 2) - w * 0.02, maxW = half * 2;
    if (maxW < 40) { this.sourceLines = []; return; }
    if (this.measure(f, s) <= maxW) { this.sourceLines = [s]; return; }
    const words = s.split(/\s+/).filter(Boolean);
    let l1 = '', i = 0;
    while (i < words.length) {
      const t = l1 ? l1 + ' ' + words[i] : words[i];
      if (this.measure(f, t) <= maxW) { l1 = t; i++; } else break;
    }
    let rest;
    if (!l1) { const e = this.ellipsize(words[0], f, maxW); l1 = e.replace('…', ''); rest = words.slice(1).join(' '); }
    else rest = words.slice(i).join(' ');
    const l2 = rest ? this.ellipsize(rest, f, maxW) : '';
    this.sourceLines = l2 ? [l1, l2] : [l1];
  }

  // ---- pre-rendered bitmaps -------------------------------------------------------------------
  mk(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

  buildBitmaps() {
    const w = this.w, h = this.h, st = this.skinDef.stage, sk = this.skinDef.meter;
    // background: flat ground + soft shadow under the album art
    this.bg = this.mk(w, h);
    const c = this.bg.getContext('2d');
    c.fillStyle = css(st.background); c.fillRect(0, 0, w, h);
    const radius = Math.max(2, h * 0.022), a = this.artRect;
    c.save();
    c.filter = `blur(${(radius * 0.57735 + 0.5).toFixed(2)}px)`;
    c.fillStyle = css(0xFF000000, 0xCC);
    c.fillRect(a.l, a.t + h * 0.010, a.r - a.l, a.b - a.t);
    c.restore();
    // meter faces
    const lw = this.leftRect.r - this.leftRect.l, lh = this.leftRect.b - this.leftRect.t;
    const m = lh * sk.bezel;
    this.faceClip = { l: m, t: m, r: lw - m, b: lh - m };
    this.faceL = this.makeFace(lw, lh);
    this.faceR = sk.ladder ? this.makeLadderPanel(this.rightRect.r - this.rightRect.l, this.rightRect.b - this.rightRect.t, sk.ladder, false) : null;
    this.labels = sk.ladder ? null : this.makeLabels(this.faceL);
  }

  roundRect(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }

  makeLadderPanel(bw, bh, ld, left) {
    const cv = this.mk(bw, bh), c = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    c.fillStyle = css(ld.panel); c.fillRect(0, 0, W, H);
    c.lineWidth = 2; c.strokeStyle = css(ld.panelEdge); c.strokeRect(1, 1, W - 2, H - 2);
    const tpFont = this.font(500, H * 0.058);
    let nw = 0;
    c.font = tpFont;
    for (const db of LADDER_LABEL_DB) nw = Math.max(nw, c.measureText(this.ladderText(db)).width);
    const g = this.ladderGeom(W, H);
    this.ladderG = g;
    for (let s = 0; s < LADDER_DB.length; s++) {
      c.fillStyle = css(this.ladderColor(LADDER_DB[s], ld), ld.unlitAlpha);
      const y1 = g.segBottom(s);
      c.fillRect(g.x0, y1 - g.segH, g.colW, g.segH);
    }
    const th = Math.max(2, H * 0.004);
    for (const db of LADDER_LABEL_DB) {
      const s = LADDER_DB.indexOf(db);
      const cy = g.segBottom(s) - g.segH / 2;
      const zero = db === 0;
      const tt = zero ? th * 1.8 : th;
      c.fillStyle = css(ld.label, zero ? 0xFF : 0x8C);
      const oX = left ? g.tickLx0 : g.tickRx0;
      c.fillRect(oX, cy - tt / 2, g.tickOut, tt);
      c.fillStyle = css(ld.label, zero ? 0x66 : 0x4A);
      const iX = left ? g.tickRx0 : g.x0 - (g.tickRx0 - (g.x0 + g.colW)) - g.tickIn;
      c.fillRect(iX, cy - th / 2, g.tickIn, th);
      c.fillStyle = css(db >= 1 ? ld.red : ld.label, 0xB4);
      c.font = tpFont;
      const by = cy + H * 0.058 * 0.34;
      if (left) { c.textAlign = 'right'; c.fillText(this.ladderText(db), g.numLX, by); }
      else { c.textAlign = 'left'; c.fillText(this.ladderText(db), g.numRX, by); }
    }
    c.fillStyle = css(ld.label, 0xC4);
    c.font = this.font(700, H * 0.050, FONT_COND);
    c.textAlign = 'center';
    c.fillText('dB', W / 2, g.dbBase);
    return cv;
  }

  ladderGeom(w, h) {
    const labelBase = h * 0.115, lh = h * 0.65, dbOff = h * 0.060;
    const pad = (h - labelBase - (lh + dbOff)) / 2;
    const top = labelBase + pad, bottom = top + lh, dbBase = bottom + dbOff;
    const colW = w * 0.40, tickOut = w * 0.042, tickIn = w * 0.022, gapC = w * 0.010, numGap = w * 0.036;
    const x0 = (w - colW) / 2, tickLx0 = x0 - gapC - tickOut, tickRx0 = x0 + colW + gapC;
    const pitch = (bottom - top) / LADDER_DB.length, segH = pitch * 0.74;
    return {
      labelBase, top, bottom, dbBase, colW, tickOut, tickIn, x0, tickLx0, tickRx0, pitch, segH,
      numLX: tickLx0 - numGap, numRX: tickRx0 + tickOut + numGap,
      segBottom: (s) => bottom - s * pitch - (pitch - segH) / 2,
    };
  }
  ladderText(db) { return db > 0 ? '+' + db : db < 0 ? '−' + -db : '0'; }
  ladderColor(db, ld) { return db >= 1 ? ld.red : db >= -3 ? ld.amber : ld.green; }

  geom(ox, oy, fw, fh) {
    const r = fw * 0.66, rBase = r * 0.88;
    return { r, rBase, cx: ox + fw / 2, py: oy + fh * 0.36 + rBase };
  }

  radial(c, cx, py, deg, r0, r1) {
    const rad = (deg * Math.PI) / 180, s = Math.sin(rad), k = Math.cos(rad);
    c.beginPath(); c.moveTo(cx + r0 * s, py - r0 * k); c.lineTo(cx + r1 * s, py - r1 * k); c.stroke();
  }

  makeFace(bw, bh) {
    const sk = this.skinDef.meter;
    if (sk.ladder) return this.makeLadderPanel(bw, bh, sk.ladder, true);
    const cv = this.mk(bw, bh), c = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    const m = H * sk.bezel, hc = H * 0.05;
    const fr = { l: m, t: m, r: W - m, b: H - m }, fw = fr.r - fr.l, fh = fr.b - fr.t;
    const fc = Math.max(2, hc - m);
    // bezel: flat rounded rectangle with one thin edge line
    c.fillStyle = css(sk.housing); this.roundRect(c, 0, 0, W, H, hc); c.fill();
    c.lineWidth = 1.5; c.strokeStyle = css(sk.housingEdge); this.roundRect(c, 0.75, 0.75, W - 1.5, H - 1.5, hc); c.stroke();
    // face: flat colour, controlled gradient
    const gx = (fr.l + fr.r) / 2, gy = fr.t + fh * 0.62, gr = fw * 0.62;
    const rg = c.createRadialGradient(gx, gy, 0, gx, gy, gr);
    rg.addColorStop(0, css(sk.faceCenter)); rg.addColorStop(0.6, css(sk.faceMid)); rg.addColorStop(1, css(sk.faceEdge));
    c.fillStyle = rg; this.roundRect(c, fr.l, fr.t, fw, fh, fc); c.fill();
    c.save();
    c.beginPath(); c.rect(fr.l, fr.t, fw, fh); c.clip();
    const g = this.geom(fr.l, fr.t, fw, fh);
    const deg2rad = (d) => (d * Math.PI) / 180;
    // red zone, 0 to +3 only
    c.lineCap = 'butt'; c.lineWidth = fh * 0.04; c.strokeStyle = css(sk.redInk);
    const rRed = g.rBase - fh * 0.11, a0 = scaleAngle(0);
    c.beginPath(); c.arc(g.cx, g.py, rRed, deg2rad(-90 + a0), deg2rad(-90 + SWEEP_DEG)); c.stroke();
    // baseline arc
    c.strokeStyle = css(sk.ink); c.lineWidth = Math.max(3, fh * 0.022);
    const aS = scaleAngle(-20) - 1.2;
    c.beginPath(); c.arc(g.cx, g.py, g.rBase, deg2rad(-90 + aS), deg2rad(-90 + SWEEP_DEG)); c.stroke();
    // ticks
    c.lineWidth = Math.max(2.5, fh * 0.014);
    for (const d of MAJOR_DB) this.radial(c, g.cx, g.py, scaleAngle(d), g.rBase - fh * 0.10, g.rBase);
    c.lineWidth = Math.max(1.5, fh * 0.0075);
    for (const d of MINOR_DB) this.radial(c, g.cx, g.py, scaleAngle(d), g.rBase - fh * 0.055, g.rBase);
    // dB labels rotated along the radius
    const lpSize = fh * 0.12, rl = g.rBase + fh * 0.135;
    c.font = this.font(700, lpSize, FONT_COND); c.textAlign = 'center';
    for (let i = 0; i < MAJOR_DB.length; i++) {
      c.fillStyle = css(MAJOR_DB[i] >= 0 ? sk.redInk : sk.labelInk);
      c.save(); c.translate(g.cx, g.py); c.rotate(deg2rad(scaleAngle(MAJOR_DB[i])));
      c.fillText(MAJOR_LABEL[i], 0, -rl + lpSize * 0.35);
      c.restore();
    }
    c.restore();
    return cv;
  }

  /** Small face labels in a separate overlay drawn after the needle; each gets a halo painted from the face itself. */
  makeLabels(faceCv) {
    const sk = this.skinDef.meter;
    const W = faceCv.width, H = faceCv.height;
    const cv = this.mk(W, H), c = cv.getContext('2d');
    const m = H * sk.bezel, fr = { l: m, t: m, r: W - m, b: H - m }, fh = fr.b - fr.t, cx = (fr.l + fr.r) / 2;
    c.beginPath(); c.rect(fr.l, fr.t, fr.r - fr.l, fh); c.clip();
    const pat = c.createPattern(faceCv, 'no-repeat');
    const label = (text, y, weight, size, spacingEm, color, fam) => {
      c.font = this.font(weight, size, fam); c.letterSpacing = `${size * spacingEm}px`; c.textAlign = 'center';
      c.lineJoin = 'round'; c.lineWidth = Math.max(4, fh * 0.035); c.strokeStyle = pat;
      c.strokeText(text, cx, y);
      c.fillStyle = css(color); c.fillText(text, cx, y);
    };
    label('dB', fr.t + fh * 0.57, 700, fh * 0.085, 0.08, sk.labelInk, FONT_COND);
    label('OUTPUT LEVEL', fr.t + fh * 0.77, 400, fh * 0.078, 0.20, sk.labelInk, FONT_COND);
    label('G&G', fr.t + fh * 0.93, 700, fh * 0.06, 0.25, ((sk.labelInk & 0x00FFFFFF) | 0xB3000000) >>> 0, FONT_COND);
    return cv;
  }

  // ---- drawing --------------------------------------------------------------------------------
  draw() {
    const c = this.ctx, st = this.skinDef.stage, pc = this.skinDef.palette;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = css(st.background); c.fillRect(0, 0, this.cw, this.ch);
    c.save();
    c.translate(this.ox, this.oy);
    c.beginPath(); c.rect(0, 0, this.w, this.h); c.clip();
    const w = this.w, h = this.h, cx = w / 2;
    c.drawImage(this.bg, 0, 0);

    this.drawMeter(c, this.leftRect, this.vuL, 'L');
    this.drawMeter(c, this.rightRect, this.vuR, 'R');
    this.drawArt(c);

    c.textAlign = 'center'; c.letterSpacing = '0px';
    c.fillStyle = css(st.title); c.font = this.font(500, this.sz.title); c.fillText(this.titleDraw, cx, this.titleY);
    c.fillStyle = css(st.artist); c.font = this.font(400, this.sz.artist); c.fillText(this.artistDraw, cx, this.artistY);
    c.fillStyle = css(st.album); c.font = this.font(400, this.sz.album); c.fillText(this.albumDraw, cx, this.albumY);

    // spectrum
    const sp = this.spec, n = BANDS, slot = (sp.r - sp.l) / n, bw = slot * 0.68, sh = sp.b - sp.t;
    const barAlpha = 1 - 0.5 * this.idleAmt;
    const led = pc.led;
    if (led && this.bandColors.length === n) this.drawLed(c, led);
    else {
      c.globalAlpha = barAlpha; c.fillStyle = this.barGrad;
      for (let i = 0; i < n; i++) {
        const x = sp.l + i * slot + (slot - bw) / 2;
        const arch = 0.07 + 0.04 * Math.sin((Math.PI * (i + 0.5)) / n);
        const bh = Math.max(this.bars[i] * sh, Math.max(3, this.idleAmt * arch * sh));
        c.fillRect(x, sp.b - bh, bw, bh);
      }
      c.globalAlpha = 1;
      if (this.idleAmt < 0.85) {
        c.fillStyle = css(pc.peak, pc.peakAlpha * (1 - this.idleAmt));
        for (let i = 0; i < n; i++) {
          const x = sp.l + i * slot + (slot - bw) / 2;
          const cy = sp.b - Math.max(3, this.peaks[i] * sh) - this.capH - 3;
          c.fillRect(x, cy, bw, this.capH);
        }
      }
      c.fillStyle = css(pc.baseline); c.fillRect(sp.l, sp.b, sp.r - sp.l, 2);
    }

    // progress
    const dur = this.getDur(), pos = this.getPos(), py = h * 0.955;
    c.fillStyle = css(0x33FFFFFF); c.fillRect(sp.l, py, sp.r - sp.l, 4);
    if (dur > 0) { c.fillStyle = css(pc.progress); c.fillRect(sp.l, py, (sp.r - sp.l) * clamp(pos / dur, 0, 1), 4); }

    // status lines
    c.fillStyle = css(st.status); c.font = this.font(400, this.sz.small);
    c.textAlign = 'left'; c.fillText('G&G RACK · ' + this.skinDef.name.toUpperCase(), w * 0.04, h * 0.06);
    if (this.info) c.fillText(this.info, w * 0.04, h * 0.097);
    c.textAlign = 'center';
    this.sourceLines.forEach((ln, i) => c.fillText(ln, cx, i === 0 ? h * 0.06 : h * 0.097));
    c.textAlign = 'right';
    c.fillStyle = css(st.artist); c.letterSpacing = `${this.sz.small * 0.05}px`;
    c.fillText('SOLO.TO/GUITARSANDGEARS', w * 0.96, h * 0.06);
    c.letterSpacing = '0px'; c.fillStyle = css(st.status);
    c.fillText(this.playing ? 'PLAYING' : 'PAUSED', w * 0.96, h * 0.097);
    c.textAlign = 'center';
    if (this.message) c.fillText(this.message, cx, this.messageY);
    c.restore();
  }

  drawLed(c, led) {
    const sp = this.spec, n = BANDS, slot = (sp.r - sp.l) / n, bw = slot * led.barFraction;
    const segs = led.segments, pitch = (sp.b - sp.t) / segs, segH = pitch * (1 - led.gapFraction);
    const litA = 255 * (1 - 0.5 * this.idleAmt);
    for (let i = 0; i < n; i++) {
      const x = sp.l + i * slot + (slot - bw) / 2, col = this.bandColors[i];
      const arch = 0.07 + 0.04 * Math.sin((Math.PI * (i + 0.5)) / n);
      const level = Math.max(this.bars[i], this.idleAmt * arch);
      const lit = clamp(Math.ceil(level * segs - 0.05), 0, segs);
      const peakSeg = this.idleAmt < 0.85 ? clamp(Math.ceil(this.peaks[i] * segs) - 1, 0, segs - 1) : -1;
      for (let s = 0; s < segs; s++) {
        const y1 = sp.b - s * pitch - (pitch - segH) / 2;
        if (s < lit) c.fillStyle = css(col, litA);
        else if (s === peakSeg) c.fillStyle = css(blend(col, 0xFFFFFFFF, led.peakMix), led.peakAlpha * (1 - this.idleAmt));
        else c.fillStyle = css(col, led.unlitAlpha);
        c.fillRect(x, y1 - segH, bw, segH);
      }
    }
  }

  drawArt(c) {
    const a = this.artRect, side = a.r - a.l;
    if (this.art && this.art.naturalWidth) {
      const s = Math.min(this.art.naturalWidth, this.art.naturalHeight);
      c.drawImage(this.art, (this.art.naturalWidth - s) / 2, (this.art.naturalHeight - s) / 2, s, s, a.l, a.t, side, a.b - a.t);
    } else if (this.logo && this.logo.naturalWidth) {
      c.drawImage(this.logo, a.l, a.t, side, a.b - a.t);
    } else {
      c.fillStyle = css(this.skinDef.stage.artPlaceholder); c.fillRect(a.l, a.t, side, a.b - a.t);
    }
  }

  drawMeter(c, r, v, letter) {
    const sk = this.skinDef.meter, rw = r.r - r.l;
    if (sk.ladder) return this.drawLadder(c, r, v, letter, sk.ladder);
    c.drawImage(this.faceL, r.l, r.t);
    const fc = this.faceClip, fw = fc.r - fc.l, fh = fc.b - fc.t;
    const g = this.geom(r.l + fc.l, r.t + fc.t, fw, fh);
    c.save();
    c.beginPath(); c.rect(r.l + fc.l, r.t + fc.t, fw, fh); c.clip();
    const len = g.rBase + fh * 0.06;
    const deg = -SWEEP_DEG + 2 * SWEEP_DEG * clamp(v, 0, 1), rad = (deg * Math.PI) / 180;
    c.strokeStyle = css(sk.needle); c.lineWidth = Math.max(2.5, fh * 0.012); c.lineCap = 'round';
    c.beginPath(); c.moveTo(g.cx, g.py); c.lineTo(g.cx + len * Math.sin(rad), g.py - len * Math.cos(rad)); c.stroke();
    c.restore();
    if (this.labels) c.drawImage(this.labels, r.l, r.t);
    const right = letter === 'R';
    c.font = this.font(700, this.sz.letter); c.fillStyle = css(sk.labelInk); c.letterSpacing = '0px';
    c.textAlign = right ? 'right' : 'left';
    const lx = right ? r.l + fc.r - fh * 0.07 : r.l + fc.l + fh * 0.07;
    c.fillText(letter, lx, r.t + fc.b - fh * 0.07);
  }

  drawLadder(c, r, v, letter, ld) {
    const left = letter === 'L';
    c.drawImage(left ? this.faceL : this.faceR, r.l, r.t);
    const g = this.ladderG;
    if (!g) return;
    const lv = clamp(v, 0, 1);
    for (let s = 0; s < LADDER_DB.length; s++) {
      if (lv < ladderPos(LADDER_DB[s])) break;
      c.fillStyle = css(this.ladderColor(LADDER_DB[s], ld));
      const y1 = r.t + g.segBottom(s);
      c.fillRect(r.l + g.x0, y1 - g.segH, g.colW, g.segH);
    }
    c.font = this.font(700, (r.b - r.t) * 0.075); c.fillStyle = css(ld.label); c.textAlign = 'center'; c.letterSpacing = '0px';
    c.fillText(left ? 'LEFT' : 'RIGHT', (r.l + r.r) / 2, r.t + g.labelBase);
  }

  /** Progress-line hit test in CSS pixels relative to the canvas. Returns 0..1 or null. */
  hitProgress(cssX, cssY) {
    const x = cssX * this.dpr - this.ox, y = cssY * this.dpr - this.oy, h = this.h, sp = this.spec;
    if (Math.abs(y - h * 0.955) > h * 0.03 || x < sp.l || x > sp.r) return null;
    return clamp((x - sp.l) / (sp.r - sp.l), 0, 1);
  }
}

if (typeof module !== 'undefined') module.exports = { Analyzer, BANDS, WINDOW };
