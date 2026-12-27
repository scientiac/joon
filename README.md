<p align="center">
  <img src="assets/moon.png" width="168" alt="Joon's moon icon">
</p>

<h1 align="center">Joon</h1>

<p align="center">A Gemini browser for the web.</p>

Joon(जुन) is a small, quiet browser for [Gemini](https://geminiprotocol.net/) and the wider smolweb. The page fills the screen; one floating navigator holds the address, tabs, history, identities, settings, and requests.

|        |        |      |
| :----: | :----: | :----: |
| ![1](images/homepage.png) | ![2](images/page.png) | ![5](images/setting.png) |
| ![3](images/urlbar.png) | ![4](images/search.png) | ![6](images/id.png) |

## Features

### Minimal interface
- **The page is the app** — one responsive **navigator** holds the browser controls and folds away while reading.
- **Material 3 colours** — light/dark/auto themes and per-capsule **site colours** (Lagrange's algorithm, with customizable colour seeds).
- **Quiet typography** — Material type scale with adjustable text size, **JetBrains Mono** for preformatted text with ANSI colours and horizontal scrolling, optional monochrome Noto Emoji, and leading-emoji link icons.
- **Cross-page text selection** — use source code mode to select and copy across lines.

### Protocols
- **Gemini** (`gemini://`) — full spec support: TOFU certificate pinning, RSA-2048 client identities, redirects, input requests (10/11), and pinned site inputs.
- **Titan** (`titan://`) — upload and edit composer inside the navigator with saved site tokens.
- **Misfin** (`misfin://`) — send messages using your identities directly from the navigator.
- **Gopher / Gophers / Gopher+** — RFC 4266 menus in monospace, search prompts, and inline media/binary downloads.
- **Finger, Spartan, Nex, Guppy, Scroll** — browse alternative smolweb capsules in the same quiet reader.
- **Markdown & Scrolltext** — renders `text/markdown`, `text/scroll`, and `text/gemini` with rich inline formatting and tables.
- **Live streams** — long-lived responses stay connected across tabs, follow the newest lines, and can open live in a new tab or side-by-side in split view.

### Browsing & tabs
- **Browser tabs** — switch between tabs from the navigator, with optional side-by-side view on wide screens.
- **History, bookmarks & find** — searchable history and bookmarks, configurable Gemini search engines, in-page find highlights, auto-reload intervals, and customizable home capsule.
- **Session restore & offline cache** — restores all tabs, back/forward stacks, and scroll positions from cache with no network wait, and falls back to saved copies when offline.
- **Browser links** — paste or enter `gemini://`, `titan://`, `gopher://`, and other supported capsule addresses.

### Joonkiri (`joon://feed`)
- **Minimal chronological feed reader** — pure gemfeed-style timeline (`## YYYY-MM-DD`, `<source> - <title>`) with zero card clutter, accessible from Settings or by setting `joon://feed` as your home capsule.
- **Supports Gemfeed, Atom, RSS & JSON Feed** — with MIME and body sniffing for misconfigured servers.
- **Add feeds anywhere** — from the **Add to Feed** chip in the navigator, link long-press menus, an inline **Add feed URL** input prompt on `joon://feed`, or the top **Add to feed** chip on detected `.atom`, `.rss`, `.xml`, `.rdf`, and JSON Feed pages.
- **Cache-first with 1-hour stale refresh** — opens instantly from cache, refreshes stale sources quietly in the background, and supports manual pull-to-refresh and source management at `joon://feed/manage`.

### Media, files & security
- **Inline media cards** — preview images, play audio, and watch video with browser controls; optional auto-load on scroll.
- **Downloads** — save media and capsule files through the browser's download manager.
- **TOFU & client certificates** — pins server certificates per host, generates RSA-2048 client identities, scopes them by URL prefix, and supports PEM import/export.

## Run the web app

```sh
npm install
npm start
```

The browser cannot open Gemini TLS, raw TCP, or Guppy UDP sockets directly. Run the C proxy in [`proxy/`](proxy/), then set `EXPO_PUBLIC_PROXY_URL` to its HTTP(S) origin before building. HTTPS-hosted Joon needs an HTTPS proxy origin.

Pushes to the `web` branch build and deploy the static web app to GitHub Pages. The deployment includes `joon.3o14.com` as its custom domain; point that domain's DNS at GitHub Pages and enable Pages deployments from GitHub Actions in the repository settings. The site defaults to `http://localhost:8765`, so each visitor runs their own proxy locally. Browsers with Local Network Access controls ask the visitor to allow that connection. To use a shared remote proxy later, set the repository Actions variable `JOON_PROXY_URL` to its HTTPS origin.

## About

Joon is built with Expo and React Native, without EAS. GitHub Actions builds every release.

## Credits

The moon icon is adapted from [Twemoji](https://github.com/jdecked/twemoji) by Twitter, Inc and other contributors, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Preformatted text uses JetBrains Mono (SIL OFL 1.1). Full notices are in [NOTICE.md](NOTICE.md).

## Privacy

Joon collects no data. See [PRIVACY.md](PRIVACY.md).

## License

Joon is released under the [MIT License](LICENSE). Bundled third-party assets keep their own licences; see [NOTICE.md](NOTICE.md).
