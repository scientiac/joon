// Signs release builds with the keystore CI provides, so `expo prebuild` output
// never needs hand edits. Reads (from environment variables):
//   JOON_KEYSTORE_PATH, JOON_KEYSTORE_PASSWORD, JOON_KEY_ALIAS, JOON_KEY_PASSWORD
// Without them (e.g. a local prebuild), release falls back to the debug key.
const { withAppBuildGradle } = require('expo/config-plugins');

const SIGNING = `
        release {
            if (System.getenv("JOON_KEYSTORE_PATH")) {
                storeFile file(System.getenv("JOON_KEYSTORE_PATH"))
                storePassword System.getenv("JOON_KEYSTORE_PASSWORD")
                keyAlias System.getenv("JOON_KEY_ALIAS")
                keyPassword System.getenv("JOON_KEY_PASSWORD")
            }
        }`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let gradle = cfg.modResults.contents;
    if (gradle.includes('JOON_KEYSTORE_PATH')) return cfg; // already applied

    // 1. Add a "release" signing config next to the template's "debug" one.
    gradle = gradle.replace(/signingConfigs\s*\{/, (m) => `${m}${SIGNING}`);

    // 2. Point the release build type at it (only when a keystore is provided).
    gradle = gradle.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
      `$1signingConfig System.getenv("JOON_KEYSTORE_PATH") ? signingConfigs.release : signingConfigs.debug`,
    );

    if (!gradle.includes('signingConfigs.release')) {
      throw new Error('withReleaseSigning: build.gradle layout changed; could not wire release signing.');
    }
    cfg.modResults.contents = gradle;
    return cfg;
  });
};
