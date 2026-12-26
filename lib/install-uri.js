const installation = require("./installation-tools");

// Browser links may prepare the Install panel, never start an installation.
module.exports = function installSource(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 2048) return null;
  try {
    return installation.source.assertSafeCatalogPackageSource(value).source;
  } catch {
    return null;
  }
};
