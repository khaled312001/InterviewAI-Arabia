// The iPhone build signs in with email and password (src/storeRules.ts), so the
// Google SDK is not linked into it. Android is unchanged.
module.exports = {
  dependencies: {
    '@react-native-google-signin/google-signin': { platforms: { ios: null } },
  },
};
