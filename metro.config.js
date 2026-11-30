const { getDefaultConfig } = require('expo/metro-config');
const { geminiBridge } = require('./scripts/gemini-bridge');

const config = getDefaultConfig(__dirname);

// Mount the dev-only Gemini bridge on the Metro server (used by Expo Go).
const previous = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = previous ? previous(middleware, server) : middleware;
  return (req, res, fallthrough) =>
    req.url.startsWith('/__gemini') ? geminiBridge(req, res) : next(req, res, fallthrough);
};

module.exports = config;
