// Expo uses this only to add the GitHub Pages project path during CI exports.
// Local development and other hosts keep the normal root-relative asset paths.
module.exports = ({ config }) => ({
  ...config,
  experiments: {
    ...config.experiments,
    baseUrl: process.env.JOON_WEB_BASE_URL || config.experiments?.baseUrl || '',
  },
});
