const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Expo's development bundle scans .env* files. Only the Mac release
// installer should read this custom file and pass in the public settings.
config.resolver.blockList = [
  ...config.resolver.blockList,
  /(?:^|[\\/])\.env\.release\.local$/,
];

module.exports = config;
