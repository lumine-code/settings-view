const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createRequire } = require("node:module");
const windowService = require("../../spec/helpers/window-service");

describe("settings icon constructor bootstrap", () => {
  let pack, bar, lease;

  function loaded(name) {
    // Linked packages and their modules can have different path spellings.
    const filename = require.resolve(path.join(pack.path, "lib", name));
    return Object.values(require.cache).some((entry) => entry?.filename === filename);
  }

  beforeEach(async () => {
    await lumine.packages.activatePackage("status-bar");
    if (lumine.packages.isPackageLoaded("settings-view"))
      await lumine.packages.unloadPackage("settings-view");
    pack = await lumine.packages.activatePackage("settings-view");
    lumine.config.set("settings-view.showSettingsIconInStatusBar", true);
    const Bar = lumine.packages.getActivePackage("status-bar").mainModule.statusBar.constructor;
    bar = new Bar();
  });
  afterEach(async () => {
    lease?.dispose();
    lease = null;
    bar.destroy();
    await lumine.packages.unloadPackage("settings-view");
  });

  it("mounts the visible gear synchronously without loading a constructor shim", () => {
    lease = pack.mainModule.consumeStatusBar(windowService(bar));
    const tile = bar
      .getRightTiles()
      .find((entry) => entry.getItem().element?.matches(".settings-icon"));
    assert.notEqual(tile, undefined);
    assert.equal(loaded("settings-icon-status-view.js"), false);
    const currentRequire = createRequire(path.join(pack.path, "package.json"));
    const Constructor = currentRequire("./lib/settings-icon-status-view");
    assert.equal(Constructor, pack.mainModule.SettingsIconStatusView);
    assert.equal(tile.getItem().constructor, Constructor);
  });

  it("loads the requested panel without evaluating unrelated package and catalog views", async () => {
    const view = await pack.mainModule.openSettingsView("lumine://config/editor");
    await conditionPromise(() => view.activePanel?.name === "Editor");
    assert.equal(loaded("panels/editor-panel.jsx"), true);
    for (const file of [
      "panels/install-panel.jsx",
      "panels/themes-panel.jsx",
      "packages/package-detail-view.jsx",
      "catalog/package-catalog-client.js",
    ]) {
      assert.equal(loaded(file), false, file);
    }
    view.showPanel("Git");
    assert.equal(loaded("panels/git-settings-panel.jsx"), true);
    const git = view.panelsByName.Git;
    view.showPanel("Editor");
    view.showPanel("Git");
    assert.equal(view.panelsByName.Git, git);
  });

  it("retains the compatibility path's constructor identity after a package reload", async () => {
    const previous = createRequire(path.join(pack.path, "package.json"))(
      "./lib/settings-icon-status-view",
    );
    await lumine.packages.unloadPackage("settings-view");
    pack = await lumine.packages.activatePackage("settings-view");
    const current = createRequire(path.join(pack.path, "package.json"))(
      "./lib/settings-icon-status-view",
    );
    assert.notEqual(current, previous);
    assert.equal(current, pack.mainModule.SettingsIconStatusView);
  });

  it("shares the constructor when the helper is loaded before the package main module", async () => {
    await lumine.packages.unloadPackage("settings-view");
    const currentRequire = createRequire(path.join(pack.path, "package.json"));
    const early = currentRequire("./lib/settings-icon-status-view");
    pack = await lumine.packages.activatePackage("settings-view");
    assert.equal(pack.mainModule.SettingsIconStatusView, early);
    assert.equal(currentRequire("./lib/settings-icon-status-view"), early);
  });
});
