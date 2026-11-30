// Extends app.json. CI passes VERSION_CODE (the run number) so every build
// installs over the previous one; locally it stays 1.
module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    versionCode: Number(process.env.VERSION_CODE) || 1,
  },
  plugins: [...(config.plugins ?? []), './plugins/withReleaseSigning'],
});
