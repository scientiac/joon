# Joon

A minimal Android client for the [Gemini protocol](gemini://geminiprotocol.net/), built with Expo + React Native. No EAS: you develop in Expo Go and GitHub Actions builds the APK.

## Develop (Expo Go)

```sh
npm install
npm start        # scan the QR code with Expo Go
```

Expo Go can't open raw TLS sockets, so in development the app sends gemini:// requests to Metro at `/__gemini` (see `metro.config.js` and `scripts/gemini-bridge.js`). Metro makes the TLS request from your computer. There's no extra process or port: if Expo Go can load the bundle, it can browse Gemini.

## Identities (client certificates)

Create or import identities in the navigator's 👤 section and switch one on per capsule. Keys are RSA-2048, generated natively (Kotlin in release builds, Node on the Metro bridge in Expo Go). The self-signed certificate is built in JS with `node-forge` (`src/certs.ts`). Private keys are kept in `expo-secure-store`. When a capsule answers 60/61/62, the navigator opens on Identities.

In Expo Go, identity keys travel to Metro over your LAN as plain HTTP so the bridge can present them. That's fine for development, and the release build never sends them anywhere. After changing `scripts/gemini-bridge.js`, restart Metro: it only loads the bridge at startup.

## Release builds

Push to `main` and `.github/workflows/android.yml` runs `expo prebuild` and Gradle, then uploads the APK as a workflow artifact. Push a `v*` tag to attach the APK to a GitHub Release. Release builds use the native `modules/gemini-socket` Kotlin module (a direct TLS socket) and never use the proxy.

Release APKs are signed with the project's release key. `plugins/withReleaseSigning.js` wires it into the generated Gradle project from three repository secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`). Run `scripts/setup-signing.sh` to create the keystore (it only asks for a password) and upload them with `gh`. Each build's version code is the workflow run number, so new APKs install over old ones. Without the secrets (e.g. forks), CI falls back to the debug key.

Keep the keystore backed up somewhere safe. If it's lost, existing installs can't be updated, only uninstalled and reinstalled.

## Layout

```
App.tsx                    browser state, navigation, Android back
src/components/            Navigator (the peel), page renderer, sections, Material 3 bits
src/theme.tsx              Material You colours + flicker-free theme switching
src/identities.tsx         identity store; src/certs.ts builds certificates
src/gemini.ts              request, redirects, transport choice
src/gemtext.ts             text/gemini parser
modules/gemini-socket/     native TLS socket + client certs + keygen (Kotlin, release builds only)
metro.config.js            mounts the dev bridge on Metro
scripts/gemini-bridge.js   dev bridge for Expo Go
```

## Security

Server certificates are pinned trust-on-first-use (`src/tofu.ts`), as in Lagrange: the first certificate a capsule presents is remembered. A different one before that expires raises a warning in the navigator instead of loading. Renewals after expiry are accepted silently.


