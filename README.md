<p align="center">
  <img src="assets/android-icon-foreground.png" width="168" alt="Joon's moon icon">
</p>

<h1 align="center">Joon</h1>

<p align="center">A Gemini browser for Android.</p>

Joon(जुन) is a small, quiet browser for [Gemini](https://geminiprotocol.net/), the text-first corner of the internet often called the smolweb. Gopher and Finger work too. The page fills the screen, and everything else waits in one floating button.

|        |        |      |
| :----: | :----: | :----: |
| ![1](images/homepage.png) | ![2](images/page.png) | ![5](images/setting.png) |
| ![3](images/urlbar.png) | ![4](images/search.png) | ![6](images/id.png) |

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
