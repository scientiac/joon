<p align="center">
  <img src="assets/android-icon-foreground.png" width="168" alt="Joon's moon icon">
</p>

<h1 align="center">Joon</h1>

<p align="center">A Gemini browser for Android.</p>

Joon is a minimal, Material You client for the [Gemini protocol](https://geminiprotocol.net/), with Gopher and Finger too. The page fills the screen. Everything else lives in one floating navigator that unfolds when you need it.

|        |        |      |
| :----: | :----: | :----: |
| ![1](images/homepage.png) | ![2](images/page.png) | ![5](images/setting.png) |
| ![3](images/urlbar.png) | ![4](images/search.png) | ![6](images/id.png) |

- Gemini first, plus Gopher menus, search and media, and Finger
- Tabs you can swipe between, history, bookmarks, and find in page
- Identities (client certificates): create, import, export, and choose per capsule
- Trust-on-first-use server certificates, with a warning if one changes
- Inline images (animated GIFs too), audio and video, zoomable full-screen images, downloads, ANSI-coloured preformatted text
- Lagrange-style per-site colours, Material You, smooth light and dark switching
- Sessions restore exactly where you left off, offline copies of visited pages
- Live streams (like chat rooms) in their own tab, connected while you post from another
- Opens gemini://, gopher:// and finger:// links from other apps

Built with Expo and React Native, without EAS: develop in Expo Go, and GitHub Actions builds the signed APK.

Joon was built with AI: designed and directed by its author, and written with Claude (Anthropic) in Claude Code. Design and architecture rules for contributors and coding agents are in [LLMs/AGENTS.md](LLMs/AGENTS.md).

## Develop (Expo Go)

```sh
npm install
npm start        # scan the QR code with Expo Go
```

Expo Go can't open raw TLS sockets, so in development the app sends gemini:// requests to Metro at `/__gemini` (see `metro.config.js` and `scripts/gemini-bridge.js`). Metro makes the TLS request from your computer. There's no extra process or port: if Expo Go can load the bundle, it can browse Gemini.

## Credits

The moon icon is adapted from [Twemoji](https://github.com/jdecked/twemoji) by Twitter, Inc and other contributors, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Preformatted text uses JetBrains Mono (SIL OFL 1.1). Full notices are in [NOTICE.md](NOTICE.md).

## License

Joon is released under the [MIT License](LICENSE). Bundled third-party assets keep their own licences; see [NOTICE.md](NOTICE.md).
