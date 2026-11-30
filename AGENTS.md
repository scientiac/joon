This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Project constraints

- **No EAS.** Do not use `eas` CLI, EAS Build/Update/Submit, or `eas login`. Release APKs are built by `.github/workflows/android.yml` (expo prebuild + Gradle on GitHub runners).
- **Never build or install on a device locally** (`expo run:android` etc.). Development testing happens in Expo Go.
- No Expo Router: this is a single-screen app (`App.tsx`). Shared code lives in `src/`.
- Gemini needs raw TLS sockets, which Expo Go lacks. `modules/gemini-socket` (local Expo module, Kotlin) does it in real builds; in Expo Go, `src/gemini.ts` falls back to the dev bridge `scripts/gemini-bridge.js`, which `metro.config.js` mounts on Metro at `/__gemini`. Keep both transports working, including client certificates (identities) and key generation.
- Colours come from `src/theme.tsx` (Material You via `PlatformColor` on Android 12+). Those aren't JS colour strings: don't interpolate or alpha-blend theme colours; fade pre-coloured layers with opacity instead.
- Containers of touchable native views (Switch, ScrollView, TextInput) must have real bounds. On Android a 0×0 absolutely-positioned parent silently blocks their touches while JS `Pressable`s keep working. Use `pointerEvents="box-none"` on full-size overlay containers instead.

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. Only add libraries that run in Expo Go, or guard them like `modules/gemini-socket` does (`requireOptionalNativeModule`).
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
