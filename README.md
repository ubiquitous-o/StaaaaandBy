# StaaaaandBy

[日本語](README.ja.md)

An Android app inspired by the iPhone's StandBy mode. While charging on a Qi pad, it shows a clock and the artwork of the currently playing track on top of the lock screen — or, when time-synced lyrics exist for the song, a lyric video.

![Demo](docs/demo.gif)

## Lyric video (v1.1.0)

Turn on **Lyric video when synced lyrics exist** in the setup screen. For every song StaaaaandBy asks [LRCLIB](https://lrclib.net) (a public, key-less community database) for time-synced lyrics by title, artist and duration. When it finds them, the slit-scan artwork is replaced by a lyric video rendered by [JIZURA](https://github.com/852wa/JIZURA), 852wa's browser engine for 文字PV, running in a WebView from the bundled `assets/lyric/`. The look is rolled fresh every time a song comes up, with every part that fits the text equally likely (JIZURA's mood filter and per-part weights are flattened), and its colours come from the album art: a dark and a light scheme are built from the cover's palette with text contrast guaranteed (7:1 body, 4.5:1 accents). A few of JIZURA's styles, fonts and its Japanese-motif set are left out of the random pick as a matter of taste (see the top of `assets/lyric/lyric.js`). Songs without synced lyrics show the artwork exactly as before. The tap zones do not change (left = previous, middle = play/pause, right = next); while lyrics are showing, the clock sits in the top-right corner and a small album thumbnail with the title and artist bottom-left, hugging the screen corners. Over the slit-scan artwork the text has no shadow and is white or near-black depending on the cover's brightness. Both orientations are handled: the page teaches JIZURA the screen's exact aspect (3:7 portrait, 7:3 landscape on the Flip), so the video fills the screen with no letterbox. Lines are broken only at word boundaries (`assets/lyric/linebreak.js` replaces JIZURA's character-count split): English words are never cut, Japanese prefers a break right after a particle and never starts a line with one. JIZURA's own HUD (title bar, timecode, lyric counter) is turned off, and so are its blur filters and glow — on a Galaxy Z Flip7's WebView those cost 60-140 ms per frame; without them the page runs at 110+ fps.

![Lyric video demo](docs/lyric-demo.gif)

This follows [jizura-sync](https://github.com/Saqoosha/jizura-sync) by Saqoosha, whose LRC-to-JIZURA conversion is used as is. Fonts load from Google Fonts on demand, so the first song after install needs a network connection for the full look.

## UI

- The artwork fills the full screen height, and **the vertical column at the current playback position is stretched horizontally, slit-scan style**, to fill the remaining screen width. The slit tracks playback progress every frame (sub-pixel rendering)
- In portrait (opt-in), the same thing happens vertically: the artwork fills the width and the row at the playback position is stretched downward, so the slit travels from top to bottom as the song plays
- High-resolution art is fetched asynchronously from `ALBUM_ART_URI`, replacing the low-resolution bitmap embedded in the metadata
- Invisible tap zones split the screen in three: left = previous track / center = play–pause / right = next track
- Clock, date, and battery are overlaid on the artwork with drop shadows. The typeface is **Fira Code** (variable font, Bold for the clock / Medium for labels), and the date is shown in English (`THU, AUG 28`)
- Track title and artist appear in the bottom left. Long strings marquee-scroll within their area (clipped with padding so the shadows don't get cut off)
- On launch, the first portrait frame is masked in black, then the UI fades in over 700 ms once the screen is landscape
- The setup screen (MainActivity) uses string resources and supports Japanese and English. It also lists installed music apps and lets you exempt them from battery optimization with one tap (see Setup)

## Install

There is no prebuilt APK: this is source code for personal use, like the projects it builds on (see [Lyric video](#lyric-video-v110) and [Spotify Web API](#spotify-web-api-optional) for why). Build it yourself and sideload it:

1. Build a debug APK (see [Build](#build)) and copy it to the phone, or install it directly with `adb install`
2. Open the APK on your phone. You may need to allow "Install unknown apps" for your browser or file manager, and Play Protect may show a warning for apps from unknown developers — that's expected for sideloaded apps
3. Follow the three setup steps shown in the app (below)

Only tested on a Galaxy Z Flip 7 (One UI). Other OEMs (especially Xiaomi/OPPO) restrict background activity launches more aggressively and may need extra battery/autostart settings — reports welcome.

## Setup (on the device)

1. Grant notification access (needed for the music display; skip it if you only want the clock)
2. Grant "Display over other apps" (required to launch the standby screen)
3. Keep your music apps awake — see below
4. Place the phone on a Qi charging pad, lying sideways. Pressing the side key to turn the screen off while charging also brings up the standby screen

Preferences (bottom of the setup screen): **Also start on wired charging** (USB too, not just Qi), **Also start when not charging** (every screen-off brings StaaaaandBy up and unplugging does not close it — the screen stays on, so it costs battery; the side key leaves) and **Also start in portrait** (any orientation, with a portrait layout).

Note: if the persistent service gets killed on Samsung devices, set Settings → Apps → StaaaaandBy → Battery → Unrestricted.

### Keeping music apps awake (remote playback)

If you play music on another device — e.g. Spotify on your Mac with Spotify Connect — the phone's Spotify app mirrors that playback into a MediaSession, and that's what StaaaaandBy displays. The catch: while mirroring, the phone's Spotify app isn't playing audio locally, so Android treats it as an idle background app and may kill it to reclaim memory. When that happens the mirror is gone and the artwork stops updating even though the music keeps playing on the other device.

The third setup step lists the supported music apps installed on the phone, shows whether each one is exempt from battery optimization, and opens its app settings with one tap. For each app, choose **Battery → Unrestricted**. This applies to any music app, not just Spotify. It makes the kill much less likely, though a true low-memory situation can still take the app down — reopening the music app restores the display.

On top of that, StaaaaandBy actively keeps the music app alive while the standby screen is showing: it holds a `bindService` connection to the app's public `MediaRoute2ProviderService` (the one the system itself binds for Spotify Connect), falling back to its `MediaBrowserService` (the entry point Android Auto uses). A process bound by a foreground app isn't treated as a background app, so Samsung's nightly "auto optimization" leaves it alone, and if it does die, the bind restarts it right away.

There is a second failure mode: the phone's Spotify stays alive but its Connect mirror silently desyncs — it keeps reporting the last state it saw (often "paused") while the Mac plays on. A watchdog logs the session state every 15 s and flags a session that looks stale (still "playing" but the extrapolated position ran past the end of the track, or "paused" for over 30 seconds on a session that was previously mirroring another device — detected via `AudioManager.isMusicActive()`: playing, but no audio on this phone). Everything is logged under the `StaaaaandBy` logcat tag.

Measured on a real device: **when remote playback stays paused for 10 minutes, Spotify tears the mirror down** and immediately re-publishes a session containing the phone's own stale local state — a different track, paused at some old position. Worse, sending `play` to a desynced mirror doesn't resume the other device: it **transfers Connect playback to the phone** (the other device goes silent and the phone starts playing). Since v1.0.9 StaaaaandBy defends against both: it remembers the last track that was mirrored, treats a reappearing session with a different track as a fake, shows **the clock only** while that suspicion holds (so you can see at a glance that the music info is gone), and ignores the tap controls so a tap can never hijack playback. As soon as playback actually resumes — on the other device or deliberately on the phone — the display recovers by itself.

The mirror can also die without being torn down: the session keeps the same track but suddenly reports "paused" while the other device plays on (measured 2026-09-04, ~6 minutes into playback). That is indistinguishable from a real pause, so since v1.0.10 the watchdog's "paused for over 30 seconds on a mirrored session" verdict also switches the display to **the clock only** and disables taps. A real pause on the other device that lasts over 30 seconds looks the same, and comes back the moment playback resumes. Whenever the display is clock-only, a tap anywhere closes StaaaaandBy and returns to the normal lock screen (it comes back on the next screen-off while still charging), and since v1.0.11 the screen is dimmed to 5% while clock-only — Qi charging already pushes the battery toward the ~45°C cutoff, so the display should not add heat when there is nothing worth looking at.

**If the display does get stuck anyway, open Spotify on the phone once and go back home** — Spotify only refreshes its Connect state when its own UI comes to the foreground. StaaaaandBy deliberately does not automate this: launching Spotify's UI while the phone is locked leaves it in a half-started state, after which Spotify opens a local audio stream every time playback resumes on the other device, and multipoint Bluetooth earbuds jump to the phone. The code for that automatic resync is still in the repo (`AUTO_RESYNC_ENABLED`), disabled for that reason.

## Spotify Web API (optional)

The phone-side Spotify Connect mirror described above is the weak link: it silently desyncs minutes into a session and there is nothing an app can do about it. As a cross-check, StaaaaandBy can ask the **Spotify Web API**, which reports what is playing on any device straight from Spotify's servers. Create your own Spotify app at [developer.spotify.com](https://developer.spotify.com/dashboard) (Web API; the owner needs Premium), register the Redirect URI `staaaaandby://spotify-callback`, paste the Client ID into the Spotify card in the setup screen and connect. Sign-in is Authorization Code with PKCE, so there is no client secret; tokens stay on the phone and go only to Spotify. Development-mode apps allow up to 5 accounts listed under the app's User Management. 

While connected, the MediaSession still drives the display and the Web API only verifies it. The standby screen calls `GET /me/player` when it opens, about every 45 seconds after that (every 60 seconds when nothing is playing), when the extrapolated position runs past the end of the track without the MediaSession announcing the next one, and when the MediaSession disappears or stops playing — one or two calls a minute in normal use. If the answer disagrees with the MediaSession (different track, playing vs. paused, or a position more than 5 seconds off), the mirror has desynced: the Web API takes over as the source and is polled every 4 seconds (timed to the end of each track; every 10–30 seconds while paused) until the MediaSession agrees with it again. Tap controls go to whichever side is currently the source; taps the MediaSession side would refuse as unsafe (a long-paused mirror) go to the Web API instead, so they act on the device that was playing and cannot hijack playback onto the phone. Every API call and every switch of source is logged with its reason under the `StaaaaandBy` logcat tag (`hybrid: ...`).

Why so sparing: earlier versions polled once a second. Spotify does not publish its rate limits, and when you hit them it can answer `429` with a `Retry-After` of many hours — which also stops every other app that polls the same account. If a `429` does arrive, the time at which calls may resume is saved on the phone, no Web API call is made before then even if the app or the standby screen is reopened, and the display keeps running from the MediaSession alone.

Please read Spotify's [Developer Policy](https://developer.spotify.com/policy) before enabling both features together: it forbids synchronizing Spotify's recordings with visual media, which a lyric video timed to the track is. This is a personal experiment — use your own Spotify app, keep it to your own accounts, and do not offer it as a service. Lyrics come from LRCLIB's community data at runtime and are not licensed or redistributed by this project.

## How it works

- **ChargingWatchService** (a persistent foreground service) watches for "power connected" and "screen off" events. When the phone is wirelessly (Qi) charging and the screen is off, it launches **StandbyActivity** on top of the lock screen (`showWhenLocked` + `turnScreenOn`). The "Display over other apps" permission (SYSTEM_ALERT_WINDOW) grants the background activity launch
- By default, wired (AC/USB) charging does not trigger it, and it only launches when the phone is physically lying sideways (an accelerometer watch keeps checking while charging, so rotating it to landscape later also works). Both can be changed in the app's Preferences: **Also start on wired charging** and **Also start in portrait**. The screen closes automatically when charging stops
- Now-playing info comes from **MediaSessionManager** + a notification listener. Works with any music app that uses MediaSession, not just Spotify. With your own Spotify app connected, the Spotify Web API cross-checks it now and then and takes over only while the two disagree
- UI is built with Jetpack Compose. Landscape by default (sensor auto-detects which way is up), full screen with all system bars hidden. With portrait enabled, the activity follows the full sensor and switches to a portrait layout

## Privacy

Nothing is collected. Notification access is used solely to read the media sessions of music apps (title, artist, artwork, playback state) — notifications themselves are never read or stored. The INTERNET permission is used for: album artwork; the title, artist, and duration of the current and next track sent to LRCLIB when the lyric video is on (the lyrics it returns are cached in the app's cache directory, up to 300 songs, so a song you have heard before needs no network); Google Fonts requests made by the lyric video page; and, only if you connect your own Spotify app, the Spotify Web API (your tokens are stored on the phone and sent only to `accounts.spotify.com` / `api.spotify.com`). There is no server of this project's own.

## Build

- Requires JDK 17 and the Android SDK (compileSdk 35). `org.gradle.java.home` in `gradle.properties` points to Homebrew's `openjdk@17`
- `./gradlew :app:assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`
- A release build (`assembleRelease`) is signed with the keystore named in `keystore.properties` (not in the repo); without one, use the debug build

## License

- Code: [MIT](LICENSE)
- The bundled [Fira Code](https://github.com/tonsky/FiraCode) font is licensed under the SIL Open Font License 1.1 — see [licenses/FiraCode-OFL.txt](licenses/FiraCode-OFL.txt)
- The bundled [JIZURA](https://github.com/852wa/JIZURA) lyric-video engine (`app/src/main/assets/lyric/jizura/`) is © 852wa, MIT — see [licenses/JIZURA-MIT.txt](licenses/JIZURA-MIT.txt). `assets/lyric/lrc.js` is taken from [jizura-sync](https://github.com/Saqoosha/jizura-sync) (MIT, Saqoosha)

## Structure

```
app/src/main/java/com/kazuto/standby/
├── MainActivity.kt                     # Setup screen (permissions / music app battery / preferences / Spotify)
├── Prefs.kt                            # User preferences (wired trigger, portrait, lyric video, Spotify tokens)
├── StandbyActivity.kt                  # The standby screen shown over the lock screen; picks the playback source
├── service/ChargingWatchService.kt     # Persistent charging/screen watcher → launches StandbyActivity
├── service/BootReceiver.kt             # Restarts the service after reboot
├── media/PlaybackSource.kt             # What the standby screen shows and controls (now-playing StateFlow + transport)
├── media/NowPlayingListenerService.kt  # Notification listener required for MediaSession access (empty)
├── media/MediaSessionWatcher.kt        # PlaybackSource from the phone's MediaSessions; stale-mirror watchdog
├── media/MusicAppKeepAlive.kt          # Keeps the music app process alive while standby is showing (bindService)
├── spotify/SpotifyAuth.kt              # Spotify sign-in (PKCE) and Web API calls
├── spotify/SpotifyWebPlayer.kt         # Reads GET /me/player on request (no polling of its own)
├── spotify/HybridPlaybackSource.kt     # PlaybackSource when connected: MediaSession leads, Web API verifies and takes over on mismatch
├── lyrics/LyricsRepository.kt          # Synced lyrics (LRC) from LRCLIB for the current track
├── ui/StandbyScreen.kt                 # Compose UI: slit-scan artwork or lyric video + clock overlay
└── ui/LyricVideo.kt                    # WebView hosting assets/lyric (JIZURA), fed the song and playback anchor
app/src/main/assets/lyric/              # Lyric video page: index.html, lyric.js (driver), lrc.js (LRC→JIZURA), jizura/ (engine)
```
