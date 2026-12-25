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

## Exerpt (this part is handwritten)

Telling that it's made with heavy use of AI is a really bad marketing strategy, especially for a community of people who thought less is more and use this protocol since it's more humane. And I am not here to market this app, I am just here to let people know that there is an another option that you can give a try if no other client satisfied your expectations. But, knowing seems to be worse than not knowing about it and using it.

I didn't want to betray you guys. It'd be like saying that the soap which you thought to be the cleanest thing that you trust to clean your body with, is made of animal fat and brutality. 

Crisis aside, I love Gemini for the fact that it is simple and once everything is in place there will be little to no changes to be made for a client. That's why clients that were stable 4-5 years ago still work as intended.

I have been a "user" of this protocol to share my poems and blogs using tildeverse since 2021. And I always wondered If I could make a client for it. I did write a terminal "client" using python that only printed a single page. I would make changes but could never actually make it exactly the way I wanted. Incompetence at it's peak, I know.

The normal web has its places like activity pub and indieweb but Gemini has a separate place in my heart. I came back to explore but none of the android clients satisfied how I looked gemini to be. A minimal place, where everything is text with no fancy elements and no bloated interface. While the clients are minimal they look old or a bit unaesthetic or just incoherent. 

I mean to say, while the clients are full of personality of their creators and I love it, none of them are of my palette.

I recently got a trial for claude pro for 7 days, and out of my ideas, a Gemini client of my taste palette was the one I decide to make, as it is simple and stable and I could use it without worrying much for years after it's completion. A project that can actually complete/finish/end. So, that even if I don't use AI again, it keeps working (for me).

Everyone has their own ethics of using AI. I am a skeptic too, matter of fact, it's my first time using claude code, except for some experiments I did a day prior. And I can say that I am satisfied with the outcome of it for this task. But this might be because I had prior experience working with React Native and Expo and knew exactly what is possible and how something can be do (in a higher level). It might be made using AI, but it's with no ill intentions.

All I have cared about is aesthetics and usability. I didn't care about the code or the ethics or what it means to write a client for an intentionally simple protocol using AI. That's why I don't care if I get bombarded with such questions. (I guess this is me caring about it.)

If you hate AI and what it means and what it made. You might skip it. But, if you want to try out a "native" , "aesthetic (imo)" client for gemini:// then I ask you to tell if if you find something wrong.

## About

Joon is built with Expo and React Native, without EAS. GitHub Actions builds every release.

It was built with AI: designed and directed by its author, and written with Claude (Anthropic) in Claude Code. The design and architecture rules for contributors and coding agents are in [AGENTS.md](AGENTS.md).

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
