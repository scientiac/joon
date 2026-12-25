<p align="center">
  <img src="assets/android-icon-foreground.png" width="168" alt="Joon's moon icon">
</p>

<h1 align="center">Joon</h1>

<p align="center">A Gemini browser for Android.</p>

Joon(जुन) is a small, quiet browser for [Gemini](https://geminiprotocol.net/) and the wider smolweb. The page fills the screen, and everything else waits in one floating button.

|        |        |      |
| :----: | :----: | :----: |
| ![1](images/homepage.png) | ![2](images/page.png) | ![5](images/setting.png) |
| ![3](images/urlbar.png) | ![4](images/search.png) | ![6](images/id.png) |

## Features

### Minimal interface
- **The page is the app** — no toolbars, tab bars, or chrome at rest; everything lives inside one floating **navigator** circle.
- **Material 3 & seamless bars** — Material You dynamic colours (Android 12+), light/dark/auto themes, per-capsule **site colours** (Lagrange's algorithm, with customizable colour seeds), and system bars matched to the page.
- **Quiet typography** — Material type scale with adjustable text size, **JetBrains Mono** for preformatted text with ANSI colours and horizontal scrolling, optional monochrome Noto Emoji, and leading-emoji link icons.
- **Cross-page text selection** — long-press page text to switch to select mode and copy across lines smoothly.

### Protocols
- **Gemini** (`gemini://`) — full spec support: TOFU certificate pinning, RSA-2048 client identities, redirects, input requests (10/11), and pinned site inputs.
- **Titan** (`titan://`) — upload and edit composer inside the navigator with saved site tokens.
- **Misfin** (`misfin://`) — send messages using your identities directly from the navigator.
- **Gopher / Gophers / Gopher+** — RFC 4266 menus in monospace, search prompts, and inline media/binary downloads.
- **Finger, Spartan, Nex, Guppy, Scroll** — browse alternative smolweb capsules in the same quiet reader.
- **Markdown & Scrolltext** — renders `text/markdown`, `text/scroll`, and `text/gemini` with rich inline formatting and tables.
- **Live streams** — long-lived responses stay connected across tabs, follow the newest lines, and can open live in a new tab or side-by-side in split view.

### Browsing & tabs
- **Horizontal tab strip** — swipe between real rendered neighbour tabs (or from the navigator); swipe past the last tab to open a new one.
- **Split view** — view and resize two tabs side by side on landscape phones and tablets (680 dp+), each in its own site colours.
- **History, bookmarks & find** — searchable history and bookmarks, configurable Gemini search engines, in-page find highlights, auto-reload intervals, and customizable home capsule.
- **Session restore & offline cache** — restores all tabs, back/forward stacks, and scroll positions from cache with no network wait, and falls back to saved copies when offline.
- **External links & share sheet** — open `gemini://`, `titan://`, `gopher://`, and `finger://` links from other apps, or share URLs and text directly to Joon.

### Joonkiri (`joon://feed`)
- **Minimal chronological feed reader** — pure gemfeed-style timeline (`## YYYY-MM-DD`, `<source> - <title>`) with zero card clutter, accessible from Settings or by setting `joon://feed` as your home capsule.
- **Supports Gemfeed, Atom, RSS & JSON Feed** — with MIME and body sniffing for misconfigured servers.
- **Add feeds anywhere** — from the **Add to Feed** chip in the navigator, link long-press menus, an inline **Add feed URL** input prompt on `joon://feed`, or the top **Add to feed** chip on detected `.atom`, `.rss`, `.xml`, `.rdf`, and JSON Feed pages.
- **Cache-first with 1-hour stale refresh** — opens instantly from cache, refreshes stale sources quietly in the background, and supports manual pull-to-refresh and source management at `joon://feed/manage`.

### Media, files & security
- **Inline media cards** — preview images (with pinch/double-tap zoom viewer for PNG, JPEG, GIF, WebP, BMP, AVIF), play audio, and watch video with native controls; optional auto-load on scroll.
- **Downloads** — save media, feed files, and Gopher binaries to a remembered downloads folder (configurable in Settings).
- **TOFU & client certificates** — pins server certificates per host (warning on unexpected changes), generates RSA-2048 client identities on-device in `expo-secure-store`, scopes them by URL prefix, and supports PEM import/export.

## Download

[<img src="images/badge_obtainium.png" alt="Get it on Obtainium" height="54">](https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22space.scientiac.joon%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Fscientiac%2Fjoon%22%2C%22author%22%3A%22scientiac%22%2C%22name%22%3A%22Joon%22%7D)

Obtainium installs Joon from this repository's releases and keeps it updated. You can also download the APK from [Releases](https://github.com/scientiac/joon/releases).

## About

Joon is built with Expo and React Native, without EAS. GitHub Actions builds every release.

## Develop (Expo Go)

```sh
npm install
npm start        # scan the QR code with Expo Go
```

Expo Go can't open raw TLS sockets, so in development the app sends gemini:// requests to Metro at `/__gemini` (see `metro.config.js` and `scripts/gemini-bridge.js`). Metro makes the TLS request from your computer. There's no extra process or port: if Expo Go can load the bundle, it can browse Gemini.

## Credits

The moon icon is adapted from [Twemoji](https://github.com/jdecked/twemoji) by Twitter, Inc and other contributors, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Preformatted text uses JetBrains Mono (SIL OFL 1.1). Full notices are in [NOTICE.md](NOTICE.md).

## Privacy

Joon collects no data. See [PRIVACY.md](PRIVACY.md).

## License

Joon is released under the [MIT License](LICENSE). Bundled third-party assets keep their own licences; see [NOTICE.md](NOTICE.md).
