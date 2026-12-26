// A catalogue install can run against an older checkout. Only editors
// without the installation API use the original module names.
function legacy(name) {
  const path = require("node:path");
  return require(path.join(lumine.application.getResourcePath(), "src", name));
}

module.exports = globalThis.lumine?.packages?.getInstallationTools?.() ?? {
  get source() {
    return legacy("package-source");
  },
  get validatePackageMetadata() {
    return legacy("package-validation").validatePackageMetadata;
  },
  get InstallationService() {
    return legacy("package-installation-service");
  },
  get git() {
    return legacy("git-executor");
  },
  get catalogCacheVersion() {
    return legacy("get-window-load-settings")().packageCatalogCacheVersion;
  },
};
