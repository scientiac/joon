<p align="center">
  <img src="assets/android-icon-foreground.png" width="168" alt="Joon's moon icon">
</p>

<h1 align="center">Joon</h1>

<p align="center">A Gemini browser for Android.</p>

Joon is a small, quiet browser for [Gemini](https://geminiprotocol.net/), the text-first corner of the internet often called the smolweb. Gopher and Finger work too. The page fills the screen, and everything else waits in one floating button.

|        |        |      |
| :----: | :----: | :----: |
| ![1](images/homepage.png) | ![2](images/page.png) | ![5](images/setting.png) |
| ![3](images/urlbar.png) | ![4](images/search.png) | ![6](images/id.png) |

## Download

[<img src="images/badge_obtainium.png" alt="Get it on Obtainium" height="54">](https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22space.scientiac.joon%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Fscientiac%2Fjoon%22%2C%22author%22%3A%22scientiac%22%2C%22name%22%3A%22Joon%22%7D)

Obtainium installs Joon from this repository's releases and keeps it updated. You can also download the APK from [Releases](https://github.com/scientiac/joon/releases).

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
