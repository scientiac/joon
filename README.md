<p align="center">
  <img src="assets/moon.png" width="144" alt="Joon moon icon">
</p>

<h1 align="center">Joon</h1>

<p align="center">A quiet browser for Gemini and the smolweb.</p>

This web edition supports Gemini, Titan, Gopher, Gophers, Gopher+, Finger, Spartan, Nex, Guppy, Scroll, Misfin, and Joonkiri feeds.

<p align="center">
  <img src="images/homepage.png" width="30%" alt="Joon home page">
  <img src="images/page.png" width="30%" alt="A page in Joon">
  <img src="images/urlbar.png" width="30%" alt="Joon navigator">
</p>

---

## Features

- One floating navigator for addresses, tabs, history, settings, and identities.
- Gemini certificates, client identities, redirects, and input requests.
- Text, ANSI colour, Markdown, media, and live stream support.
- Browser-based downloads and encoded links for sharing pages.
- Joonkiri reader for Gemfeed, Atom, RSS, RDF, and JSON Feed.

## Get Joon for Android

<p align="center">
  <a href="https://github.com/scientiac/joon/releases/latest">
    <img src="images/badge_github.png" width="160" alt="Get Joon on GitHub">
  </a>&nbsp;&nbsp;
  <a href="https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22space.scientiac.joon%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Fscientiac%2Fjoon%22%2C%22author%22%3A%22scientiac%22%2C%22name%22%3A%22Joon%22%7D">
    <img src="images/badge_obtainium.png" width="160" alt="Get Joon on Obtainium">
  </a>
</p>

## Run on the web

```sh
npm install
npm start
```

Joon needs a proxy for capsule connections. Build and run the included proxy:

```sh
make -C proxy
./proxy/proxy 8765
```

The web app uses `http://localhost:8765` by default. Set `EXPO_PUBLIC_PROXY_URL` to a different proxy origin when needed. HTTPS sites require an HTTPS proxy.

The `web` branch deploys to GitHub Pages through GitHub Actions. Pages cannot run the proxy, so visitors need a local proxy or a hosted HTTPS proxy configured with the `JOON_PROXY_URL` Actions variable.

## About

Built with Expo and React Native. Releases are built with GitHub Actions.

---

## Project info

- [Privacy](PRIVACY.md)
- [Credits and third-party notices](NOTICE.md)
- [MIT License](LICENSE)
