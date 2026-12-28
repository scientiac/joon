// CI passes an ABI-specific VERSION_CODE. The checked-in base code keeps source
// builds reproducible and lets F-Droid calculate ordered codes for each ABI.
module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    versionCode: Number(process.env.VERSION_CODE) || config.android?.versionCode || 1,
  },
  plugins: [...(config.plugins ?? []), './plugins/withReleaseSigning'],
});
