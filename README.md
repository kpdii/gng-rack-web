# G&G Rack, web version

A browser music player with analog VU meters, a spectrum analyzer and ten display skins.
It plays from your own Navidrome (or another Subsonic-compatible) server. This page contains no music
and no server address: you sign in with your own server, username and password, and audio streams
straight from your server to your browser.

You need your own music server. Nothing here provides one.

## Use

Open the hosted page, or serve the files yourself:

    python -m http.server 8000      # then open http://localhost:8000

Sign in with your server address (https required, except localhost), username and password.
The password is used once to make a login token and is not stored.

## Install as an app

Over https, the page can be installed: iPad Safari, Share, Add to Home Screen; Edge or Chrome on Windows, Install app.
It opens full screen in its own window. Only the page files are cached for launching offline; your server, streams and
cover art are never cached, and music still needs your server. On iOS, audio can pause when the screen locks.

## Keys

Space play/pause, N/P next/previous, Left/Right seek 10 s, Up/Down volume, M library, S next skin
(Shift+S previous), F full screen, Esc close library. Click the thin progress line to seek.

## Spectrum needs one server header

The browser only lets the page read audio for the meters and spectrum if your server sends
`Access-Control-Allow-Origin` on `/rest/stream` for the address you open this page from.
Without it, playback and browsing still work and the display shows "NO AUDIO DATA".

Caddy example (replace the origin with the address of this page):

    header /rest/* {
        Access-Control-Allow-Origin "https://YOUR-PAGE-ADDRESS"
        Access-Control-Expose-Headers "Content-Length, Content-Range, Accept-Ranges"
        Vary Origin
    }

Other reverse proxies need the equivalent headers. Then press "Retest spectrum" in the library.
Hosting a copy of these files on the same address as your server avoids the header entirely.

## Not in this version

Gapless playback (short gap between tracks), radio song titles, resume of the last queue.
Tested against a mock server only so far; real-server reports welcome.

## License

MIT, see LICENSE.
