'use strict';
// Subsonic / Navidrome client. Port of Subsonic.kt. The password is never stored: only the
// token md5(password + salt) and the salt are kept. Error messages never contain URLs or tokens.

function md5(str) {
  const utf8 = new TextEncoder().encode(str);
  const n = utf8.length;
  const total = (((n + 8) >> 6) + 1) * 16;
  const w = new Int32Array(total);
  for (let i = 0; i < n; i++) w[i >> 2] |= utf8[i] << ((i % 4) * 8);
  w[n >> 2] |= 0x80 << ((n % 4) * 8);
  w[total - 2] = (n * 8) | 0;
  w[total - 1] = Math.floor((n * 8) / 4294967296) | 0;
  const K = new Int32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const R = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
  for (let o = 0; o < total; o += 16) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const x = (a + f + K[i] + w[o + g]) | 0;
      const s = R[(i >> 4) * 4 + (i % 4)];
      a = d; d = c; c = b;
      b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  let out = '';
  for (const v of [a0, b0, c0, d0]) for (let i = 0; i < 4; i++) out += ((v >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
  return out;
}

class SubsonicError extends Error {}

const Subsonic = (() => {
  const API_VERSION = '1.16.1';
  const CLIENT = 'gng-web';
  let jsonpMode = false;       // set after a cross-origin fetch is refused; JSONP needs no CORS headers
  let jsonpSeq = 0;

  function randomSalt() {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  /** HTTPS only (plain http is allowed for localhost, for testing). Accepts host, https://host, trailing / or /rest. */
  function normalizeBase(input) {
    let s = (input || '').trim();
    if (!s) throw new SubsonicError('Enter the server address');
    const local = /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(s);
    if (/^http:\/\//i.test(s) && !local) throw new SubsonicError('HTTPS is required (address must start with https://)');
    if (!/^https?:\/\//i.test(s)) s = (local ? 'http://' : 'https://') + s;
    s = s.replace(/\/+$/, '');
    if (/\/rest$/i.test(s)) s = s.slice(0, -5);
    return s;
  }

  function makeCreds(base, user, password) {
    if (!user.trim()) throw new SubsonicError('Enter the username');
    if (!password) throw new SubsonicError('Enter the password');
    const salt = randomSalt();
    return { baseUrl: normalizeBase(base), user: user.trim(), salt, token: md5(password + salt) };
  }

  function url(c, endpoint, extra = {}) {
    const q = new URLSearchParams({ u: c.user, t: c.token, s: c.salt, v: API_VERSION, c: CLIENT, f: 'json' });
    for (const [k, v] of Object.entries(extra)) q.set(k, String(v));
    return `${c.baseUrl}/rest/${endpoint}.view?${q}`;
  }

  function jsonp(u) {
    return new Promise((resolve, reject) => {
      const cb = `__gng_cb${++jsonpSeq}`;
      const s = document.createElement('script');
      const done = () => { delete window[cb]; s.remove(); clearTimeout(timer); };
      const timer = setTimeout(() => { done(); reject(new SubsonicError('Cannot reach the server')); }, 20000);
      window[cb] = (data) => { done(); resolve(data); };
      s.onerror = () => { done(); reject(new SubsonicError('Cannot reach the server')); };
      s.src = u.replace('f=json', 'f=jsonp') + '&callback=' + cb;
      document.head.appendChild(s);
    });
  }

  async function getJson(c, endpoint, extra = {}) {
    const u = url(c, endpoint, extra);
    let body;
    if (!jsonpMode) {
      try {
        const r = await fetch(u, { cache: 'no-store' });
        if (!r.ok) throw new SubsonicError(`Server answered HTTP ${r.status}`);
        body = await r.json();
      } catch (e) {
        if (e instanceof SubsonicError) throw e;
        if (e instanceof SyntaxError) throw new SubsonicError('Unexpected server response (is this a Navidrome/Subsonic server?)');
        // fetch refused (no CORS headers or unreachable): try JSONP once and keep using it if it works
        body = await jsonp(u);
        jsonpMode = true;
      }
    } else {
      body = await jsonp(u);
    }
    const resp = body && body['subsonic-response'];
    if (!resp) throw new SubsonicError('Unexpected server response (is this a Navidrome/Subsonic server?)');
    if (resp.status !== 'ok') {
      const err = resp.error || {};
      if (err.code === 40 || err.code === 41) throw new SubsonicError('Wrong username or password');
      throw new SubsonicError('Server error: ' + (err.message || 'request failed'));
    }
    return resp;
  }

  const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);

  function parseTracks(list) {
    return arr(list).filter((o) => o && o.id).map((o) => {
      const rg = o.replayGain;
      let gainDb = null;
      if (rg && typeof rg === 'object') {
        if (typeof rg.trackGain === 'number') gainDb = rg.trackGain;
        else if (typeof rg.albumGain === 'number') gainDb = rg.albumGain;
      }
      return {
        id: String(o.id), title: o.title || '(untitled)', artist: o.artist || '', album: o.album || '',
        coverArt: o.coverArt || null, suffix: o.suffix || '', albumId: o.albumId || null,
        duration: typeof o.duration === 'number' ? o.duration : 0, gainDb,
      };
    });
  }
  const parseAlbums = (list) => arr(list).map((o) => ({
    id: String(o.id), name: o.name || o.title || '(untitled)', artist: o.artist || '', songCount: o.songCount || 0,
  }));
  const parseArtists = (list) => arr(list).map((o) => ({
    id: String(o.id), name: o.name || '(unknown)', albumCount: o.albumCount || 0,
  }));

  return {
    md5, normalizeBase, makeCreds, SubsonicError,
    ping: (c) => getJson(c, 'ping'),
    async playlists(c) {
      const r = await getJson(c, 'getPlaylists');
      return arr(r.playlists && r.playlists.playlist).map((o) => ({
        id: String(o.id), name: o.name || '(unnamed)', owner: o.owner || '', songCount: o.songCount || 0, isPublic: !!o.public,
      }));
    },
    async radios(c) {
      const r = await getJson(c, 'getInternetRadioStations');
      return arr(r.internetRadioStations && r.internetRadioStations.internetRadioStation)
        .filter((o) => o.streamUrl)
        .map((o) => ({ id: String(o.id), name: o.name || '(unnamed)', streamUrl: o.streamUrl }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    },
    async albumList(c, type, size = 100) {
      const r = await getJson(c, 'getAlbumList2', { type, size });
      return parseAlbums(r.albumList2 && r.albumList2.album);
    },
    async albums(c) {
      const out = [];
      for (let offset = 0; offset < 2000; offset += 500) {
        const r = await getJson(c, 'getAlbumList2', { type: 'alphabeticalByName', size: 500, offset });
        const page = parseAlbums(r.albumList2 && r.albumList2.album);
        out.push(...page);
        if (page.length < 500) break;
      }
      return out;
    },
    async artists(c) {
      const r = await getJson(c, 'getArtists');
      const out = [];
      for (const idx of arr(r.artists && r.artists.index)) out.push(...parseArtists(idx.artist));
      return out;
    },
    async artistAlbums(c, id) {
      const r = await getJson(c, 'getArtist', { id });
      return parseAlbums(r.artist && r.artist.album);
    },
    async albumTracks(c, id) {
      const r = await getJson(c, 'getAlbum', { id });
      return parseTracks(r.album && r.album.song);
    },
    async playlistTracks(c, id) {
      const r = await getJson(c, 'getPlaylist', { id });
      return parseTracks(r.playlist && r.playlist.entry);
    },
    async searchAll(c, query) {
      const r = await getJson(c, 'search3', { query, songCount: 30, albumCount: 20, artistCount: 20 });
      const s = r.searchResult3 || {};
      return { songs: parseTracks(s.song), albums: parseAlbums(s.album), artists: parseArtists(s.artist) };
    },
    async scrobble(c, id, submission) {
      try { await getJson(c, 'scrobble', { id, submission, time: Date.now() }); } catch (e) { /* best effort */ }
    },
    /** raw = original file. Fallback = mp3 320 kbps, used if the browser cannot decode the original. */
    streamUrl: (c, id, transcode) => transcode
      ? url(c, 'stream', { id, format: 'mp3', maxBitRate: 320 })
      : url(c, 'stream', { id, format: 'raw' }),
    coverArtUrl: (c, id, size) => url(c, 'getCoverArt', { id, size }),
  };
})();

if (typeof module !== 'undefined') module.exports = { md5, Subsonic, SubsonicError };
