# F-Droid release

Joon's Android source is prepared for an F-Droid build from the `master` branch. The app uses Expo Continuous Native Generation: the Android project is generated from the tagged source during both GitHub Actions and the F-Droid build. Do not commit a generated `android/` directory.

## Release sequence

1. Bump the app version and add a short release note:

   ```sh
   node scripts/bump-version.js 1.15.2 "Short description of the release."
   ```

   This updates `app.json`, the npm package version and lockfile, the stable Android base version code, and the F-Droid changelog. Use the next unused version. Do not reuse a released version code.

2. Review and push the release commit to `master`. The Android workflow builds `armeabi-v7a`, `arm64-v8a`, `x86`, and `x86_64` in parallel, verifies their signatures, and publishes them together.
3. Each release includes an architecture-labeled APK (`joon-<version>-<abi>-<code>.apk`) and a version-code filename used by F-Droid (`joon-<version>-<code>.apk`). All four APKs use distinct increasing codes and must share the same release signing key.
4. After all four APKs appear on the GitHub release, use **Actions → Submit to F-Droid → Run workflow** and enter the release version. The workflow opens or updates a merge request from the configured GitLab fork to `fdroid/fdroiddata`.
5. F-Droid maintainers run their metadata/build checks and review the merge request. They control acceptance and publication; upstream automation cannot merge or publish it.

The release code scheme is `baseVersionCode * 10 + ABI slot`: 1 for ARMv7, 2 for ARM64, 3 for x86, and 4 for x86_64. Keep this scheme for all future versions. Android selects the highest compatible code.

## One-time GitLab setup

1. Create a GitLab account and fork [`fdroid/fdroiddata`](https://gitlab.com/fdroid/fdroiddata).
2. Create a GitLab personal access token with the `api` scope. Store it as the GitHub Actions secret `FDROID_GITLAB_TOKEN`.
3. Set the GitHub Actions repository variable `FDROID_GITLAB_PROJECT` to your fork path, such as `your-name/fdroiddata`.
4. Make sure GitHub Actions has the repository's release signing secrets configured: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, and `ANDROID_KEY_PASSWORD`. The fallback debug key is not suitable for a stable public release or signature continuity.

The submission workflow checks that all four ABI APKs exist on the GitHub release. The F-Droid metadata builds Joon from source and F-Droid signs those builds with its own key. This is necessary because the NDK-built native libraries in the GitHub APKs differ byte-for-byte from the F-Droid builds across their separate build environments, so upstream signature copying cannot verify. F-Droid-signed installs will not update an installation signed by Joon's release key; users who switch from the GitHub or Play release must uninstall that copy first. Its `scanignore: node_modules` entry is needed because locked npm dependencies contain platform-specific binaries and archives that are irrelevant to Android's build but otherwise fail F-Droid's source scan.

## Store images

The Fastlane metadata is in `fastlane/metadata/android/en-US/`. It already contains the title, summary, description, 512×512 icon, 1024×500 feature graphic, six numbered phone screenshots, and a release changelog. The screenshots are the app's current checked-in captures. Before submission, review them on a real device and replace any that no longer represent the release. Save portrait captures as PNG files named `1.png`, `2.png`, etc. in `images/phoneScreenshots/`. Useful captures show the welcome page, a Gemini page, the navigator, settings, and identity/input flows. Do not include personal data or credentials.

## Checks and known limits

`node scripts/check-fdroid-metadata.js` checks listing lengths, image dimensions/names, version-code layout, and changelog presence. CI runs it during the primary Android build.

F-Droid's build server is the final test for the generated Expo/Gradle recipe. Expo, React Native, Hermes, Android SDK build-tools, and npm dependencies must all resolve from permitted source or trusted repositories. F-Droid does not compare its output with the upstream APK because NDK outputs differ between the two build environments. The first merge request may need adjustments to the Node/Android toolchain or build recipe based on F-Droid's build logs.
