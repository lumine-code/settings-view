const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const tick = require("../../spec/helpers/test-timers")();

describe("Settings package list card ownership", () => {
  let settings, manager, panels, root;
  beforeEach(async (t) => {
    for (const name of ["openPath", "openExternal", "openApplication", "showItemInFolder"])
      t.mock.method(lumine.shell, name, async () => {});
    t.mock.method(lumine.application, "openWindow", async () => {});
    const pack = await lumine.packages.activatePackage("settings-view");
    root = require("node:path").join(pack.path, "lib");
    manager = new (require(require("node:path").join(root, "catalog/package-manager")))();
    const getAvatarCacheResult = { avatar() {} };
    t.mock.method(manager, "getAvatarCache", () => getAvatarCacheResult);
    const getInstalledResult = { dev: [], core: [], user: [], git: [] };
    t.mock.method(manager, "getInstalled", async () => getInstalledResult);
    const getOutdatedResult = [];
    t.mock.method(manager, "getOutdated", async () => getOutdatedResult);
    settings = new (require(require("node:path").join(root, "settings-view")))();
    panels = [];
  });
  afterEach(async () => {
    for (const panel of panels) {
      for (const list of Object.values(panel.itemViews)) {
        for (const card of list.getViews()) if (!card.destroyed) await card.destroy();
      }
      await panel.destroy();
    }
    await settings.destroy();
    await lumine.packages.deactivatePackage("settings-view");
  });
  for (const moduleName of ["installed-packages-panel", "themes-panel"]) {
    it(`only shows ${moduleName} placeholders for a slow initial load`, async () => {
      const deferred = Promise.withResolvers();
      manager.getInstalled.mock.mockImplementationOnce(() => deferred.promise);
      const Panel = require(require("node:path").join(root, "panels", moduleName));
      const panel = new Panel(settings, manager);
      panels.push(panel);
      const { installedLoadingArea } = panel.refs;
      tick(199);
      assert.equal(installedLoadingArea.style.display, "none");
      tick(1);
      assert.equal(installedLoadingArea.style.display, "");
      await panel.loadPackages();
      assert.equal(panel.element.querySelector(".loading-area"), null);
      const current = panel.packages;
      deferred.resolve({ dev: [], core: [], user: [], git: [] });
      await Promise.resolve();
      tick(200);
      assert.equal(panel.packages, current);
      assert.equal(panel.element.querySelector(".loading-area"), null);
    });
    it(`retires its actual ${moduleName} cards and copied list observers`, async (t) => {
      const Panel = require(require("node:path").join(root, "panels", moduleName));
      const panel = new Panel(settings, manager);
      panels.push(panel);
      globalThis.attachToDOM(panel.element);
      await Promise.resolve();
      await Promise.resolve();
      panel.items.dev.setItems([
        { name: "owned-card", version: "1.0.0", repository: "audit/owned-card" },
      ]);
      const card = panel.itemViews.dev.getViews()[0];
      assert.notEqual(card, undefined);
      const update = t.mock.method(card, "updateDisabledState");
      await panel.destroy();
      lumine.config.set("core.disabledPackages", ["owned-card"]);
      assert.equal(update.mock.callCount(), 0);
      assert.equal(card.destroyed, true);
      const create = t.mock.method(panel, "createPackageCard");
      const newItem = {
        name: "another-owned-card",
        version: "1.0.0",
        repository: "audit/another-owned-card",
      };
      panel.items.dev.setItems([newItem]);
      assert.equal(panel.itemViews.dev.getViews().length, 0);
      assert.equal(create.mock.callCount(), 0);
    });
  }
  it("keeps the installed list available when checking for updates fails", async (t) => {
    const error = new Error("Update check failed");
    const mockFailure = error;
    manager.getOutdated.mock.mockImplementation(() => Promise.reject(mockFailure));
    const report = t.mock.method(console, "error", () => {});
    const Panel = require(require("node:path").join(root, "panels/installed-packages-panel"));
    const panel = new Panel(settings, manager);
    panels.push(panel);

    await conditionPromise(() => report.mock.callCount() === 1 && panel.packages != null);
    assert.deepEqual(globalThis.callArgs(report), [[error.message, error.stack]]);
    assert.deepEqual(panel.availableUpdates, []);
    assert.deepEqual(panel.packages.installed, []);
  });
  it("ignores a copied pending theme configuration update after the actual panel closes", async (t) => {
    const Panel = require(require("node:path").join(root, "panels/themes-panel"));
    const panel = new Panel(settings, manager);
    panels.push(panel);
    const update = t.mock.method(panel, "updateThemeConfig");
    panel.scheduleUpdateThemeConfig();
    await panel.destroy();
    assert.doesNotThrow(() => tick(100));
    assert.equal(update.mock.callCount(), 0);
  });
  it("does not report a stale frontend failure when native theme enumeration finishes after close", async (t) => {
    let finish;
    const mockResult = new Promise((resolve) => (finish = resolve));
    manager.getInstalled.mock.mockImplementation(() => mockResult);
    const Panel = require(require("node:path").join(root, "panels/themes-panel"));
    const panel = new Panel(settings, manager);
    panels.push(panel);
    const notification = t.mock.method(lumine.notifications, "addError");
    await panel.destroy();
    finish({ dev: [], core: [], user: [], git: [] });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(panel.packages, undefined);
    assert.equal(notification.mock.callCount(), 0);
  });
});
