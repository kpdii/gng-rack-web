# G&G Rack, web version

Browser player for Navidrome with the same meters, spectrum and ten skins as the Android TV app.
No build step, no dependencies. Skins, drawing and analysis are ports of the Android sources.

## Run

Serve this folder and open it in Brave or Chrome:

    cd web
    python -m http.server 8000      # then open http://localhost:8000

Opening index.html directly also works once the server allows any origin (see below). Sign in with your server address (https), username and password.
The password is used once to make a login token and is not stored.

## Install as an app (PWA)

Served over https (or localhost), the page can be installed: iPad Safari, Share, Add to Home Screen; Edge or Chrome on Windows, Install app.
It then opens full screen in its own window. `sw.js` caches only the page files (so it launches offline); your server,
streams and cover art are never cached. Music still needs your server. On iOS, audio can pause when the screen locks.
After an update, close and reopen the app once to pick up the new files.

## Keys

Space play/pause, N/P next/previous, Left/Right seek 10 s, Up/Down volume, M library, H shuffle, R repeat, S next skin
(Shift+S previous), F full screen, Esc close library. Click the thin progress line to seek.

## Spectrum needs a CORS header

The page talks to your server directly, so your server has to allow it: it must send
`Access-Control-Allow-Origin` for the address you open this page from. Without it, sign-in fails with
"Cannot reach the server", and if only the audio stream lacks it, playback works but the meters and spectrum
show "NO AUDIO DATA". Reload the page after fixing it.
Hosting a copy of these files on the same address as your server avoids all of this.

Caddy example. Use `"*"` to work from any address, including a copy opened straight from a file (its origin is
`null`) or from localhost. This is safe here because Navidrome checks the username and password on every request
and the page sends no cookies. To allow one site only, put its address in place of `"*"`:

    handle /rest/* {
        header {
            Access-Control-Allow-Origin "*"
            Access-Control-Expose-Headers "Content-Length, Content-Range, Accept-Ranges"
            Vary Origin
        }
        reverse_proxy 127.0.0.1:4533 {
            header_down -Access-Control-Allow-Origin
            header_down -Access-Control-Expose-Headers
        }
    }

The `header_down` lines matter with Navidrome: it sends its own `Access-Control-Allow-Origin` and expose
headers, and a response with two copies of that header is rejected by browsers. Strip Navidrome's copy
when you add yours. Other reverse proxies need the equivalent. This was verified with one Navidrome behind
Caddy, so treat the snippet as a starting point rather than a guarantee.

## Sign-in and privacy

Your password is used once to make a login token (the standard Subsonic token and salt) and is not stored.
The server address, username, token and salt are saved in this browser so you stay signed in. Anyone who can
read this browser's storage could use that token against your server until your password changes, and the token
also appears in the stream and cover URLs the page requests, so it can show up in your server logs.
On a shared computer, untick "Keep me signed in on this device" at sign-in (the sign-in then ends when the tab
closes) and use Sign out when done. The page makes requests only to the server you enter.

## Web compared with the TV app

| | Web | Android TV |
|---|---|---|
| Meters, spectrum, ten skins | yes | yes |
| Upright phone layout | yes | not applicable |
| Queue view, Shuffle, Repeat | yes (queue is view and jump only) | yes (queue also reorders and removes) |
| Library, playlists, radio, scrobbling | yes | yes |
| Gapless playback | no | yes |
| Radio song titles | no | yes |
| Resume of the last queue | yes (queue and position, comes back paused; Play with an empty queue starts random songs) | yes |
| Remote, media keys and voice | keyboard and media keys | Fire and Android TV remote |
| Spectrum needs server CORS header | yes | no |
| Spectrum on radio stations | only if the station allows it (CORS) | yes |

## Radio and the spectrum

The browser only lets a page analyze audio from another site if that site allows it (a CORS header). Navidrome
behind your own proxy can be set up for this; internet radio stations decide for themselves. A station that does
not allow it still plays, but the meters and spectrum stay flat and the display says so. KXT 91.7 allows it.
Nothing on the page can work around a station that refuses.

If a browser plays a station but hands the page only silence (suspected on iPhone and iPad Safari), the display now says "NO AUDIO DATA" after about six seconds instead of sitting idle. Streamed music is unaffected.

## Tested

A mock Subsonic server in headless Chrome (sign-in, browsing, playback, meters, spectrum, radio, all ten skins,
install and offline launch), and one real Navidrome server behind Caddy (sign-in, playback and spectrum, confirmed
by the owner). Not yet tested: other servers, Safari, iPad install, Windows install, audio when the iPad screen
locks. Reports welcome.


## Updating the page (maintainers)

The build number appears in the Library footer. When you change any page file, set the same new value in three places:
`GNG_WEB_VERSION` and the `?v=` tags in `index.html`, and `CACHE` in `sw.js`. This makes sure browsers and installed copies
pick up the update with an ordinary reload.
