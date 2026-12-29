// The first inventory card is built synchronously. Load only the public
// semver functions used by cards, update checks and catalogue snapshots.
module.exports = {
  valid: require("semver/functions/valid"),
  validRange: require("semver/ranges/valid"),
  satisfies: require("semver/functions/satisfies"),
  eq: require("semver/functions/eq"),
  gt: require("semver/functions/gt"),
  prerelease: require("semver/functions/prerelease"),
  rcompare: require("semver/functions/rcompare"),
};
