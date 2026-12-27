const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const UpdatesPanel = require("../../lib/panels/updates-panel");
const PackageManager = require("../../lib/catalog/package-manager");
const SettingsView = require("../../lib/settings-view");

describe("UpdatesPanel", () => {
  const tick = require("../../spec/helpers/test-timers")();
  let panel = null;
  let packageManager = null;

  beforeEach(() => {
    packageManager = new PackageManager();
  });

  afterEach(() => {
    if (panel) panel.destroy();
  });

  it("lists the installed packages that have a newer version", async (t) => {
    const getGitPackageUpdatesResult = Promise.resolve([
      { name: "updatable", repository: "owner/updatable", latestSha: "a".repeat(40) },
    ]);
    const getUpdates = t.mock.method(
      packageManager,
      "getGitPackageUpdates",
      () => getGitPackageUpdatesResult,
    );

    panel = new UpdatesPanel(new SettingsView(), packageManager);

    await panel.loadPromise;
    // Updates come from the install receipts, not the catalog.
    assert.ok(getUpdates.mock.callCount() > 0);
    assert.deepEqual(
      panel.packageCards.map((card) => card.pack.name),
      ["updatable"],
    );
    assert.equal(panel.refs.updateCount.textContent, "1");
  });

  it("reports when everything is up to date", async (t) => {
    const getGitPackageUpdatesResult2 = Promise.resolve([]);
    t.mock.method(packageManager, "getGitPackageUpdates", () => getGitPackageUpdatesResult2);

    panel = new UpdatesPanel(new SettingsView(), packageManager);

    assert.equal(panel.refs.loadingMessage.style.display, "none");
    await panel.loadPromise;
    tick(200);
    assert.equal(panel.refs.loadingMessage.style.display, "none");
    assert.equal(panel.packageCards.length, 0);
    assert.equal(panel.refs.updateCount.textContent, "0");
    assert.ok(panel.refs.statusMessage.textContent.includes("up to date"));
  });

  it("keeps the previous rows until a slow refresh publishes a replacement", async (t) => {
    const refresh = Promise.withResolvers();
    const check = t.mock.method(packageManager, "getGitPackageUpdates", () => refresh.promise);
    check.mock.mockImplementationOnce(async () => [{ name: "first", repository: "owner/first" }]);
    panel = new UpdatesPanel(new SettingsView(), packageManager);
    await panel.loadPromise;
    const [previous] = panel.packageCards;
    const { updatesContainer, loadingMessage, updateCount } = panel.refs;
    const loading = panel.loadUpdates();
    tick(199);
    assert.equal(loadingMessage.style.display, "none");
    tick(1);
    assert.equal(loadingMessage.style.display, "");
    assert.equal(updatesContainer.contains(previous.element), true);
    assert.equal(updatesContainer.inert, true);
    assert.equal(updateCount.textContent, "1");
    packageManager.replaceAvailableUpdates([{ name: "current", repository: "owner/current" }]);
    assert.equal(previous.destroyed, true);
    assert.equal(loadingMessage.style.display, "none");
    assert.equal(updatesContainer.inert, false);
    const [current] = panel.packageCards;
    refresh.resolve([]);
    await loading;
    assert.equal(panel.packageCards[0], current);
    assert.equal(current.pack.name, "current");
  });

  it("restores actions and reports a failed update check without clearing the last results", async (t) => {
    const notify = t.mock.method(lumine.notifications, "addError", () => {});
    const refresh = Promise.withResolvers();
    const check = t.mock.method(packageManager, "getGitPackageUpdates", () => refresh.promise);
    check.mock.mockImplementationOnce(async () => [{ name: "first", repository: "owner/first" }]);
    panel = new UpdatesPanel(new SettingsView(), packageManager);
    await panel.loadPromise;
    const [previous] = panel.packageCards;
    const loading = panel.loadUpdates();
    tick(200);
    refresh.reject(new Error("offline"));
    await loading;
    assert.equal(notify.mock.callCount(), 1);
    assert.equal(panel.packageCards[0], previous);
    assert.equal(panel.refs.updatesContainer.inert, false);
    assert.equal(panel.refs.loadingMessage.style.display, "none");
  });

  it("observes the shared update state after its initial direct check", async (t) => {
    const getGitPackageUpdatesResult3 = Promise.resolve([]);
    t.mock.method(packageManager, "getGitPackageUpdates", () => getGitPackageUpdatesResult3);
    panel = new UpdatesPanel(new SettingsView(), packageManager);
    await panel.loadPromise;

    packageManager.replaceAvailableUpdates([
      {
        name: "new-update",
        repository: "owner/new-update",
        latestSha: "b".repeat(40),
      },
    ]);
    assert.deepEqual(
      panel.packageCards.map((card) => card.pack.name),
      ["new-update"],
    );
    assert.equal(panel.refs.updateCount.textContent, "1");

    packageManager.replaceAvailableUpdates([]);
    assert.deepEqual(panel.packageCards, []);
    assert.equal(panel.refs.updateCount.textContent, "0");
  });
});

describe("Settings Updates panel ownership", () => {
  it("publishes a pending Git check to the replacement Settings tab", async (t) => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    const pack = await lumine.packages.activatePackage("settings-view");
    const Manager = require(path.join(pack.path, "lib", "catalog/package-manager"));
    const name = "updates-owner-fixture";
    const latestSha = "b".repeat(40);
    const installed = {
      name,
      version: "1.0.0",
      repository: `fixture/${name}`,
      apmInstallSource: {
        type: "git",
        source: `fixture/${name}`,
        sha: "a".repeat(40),
        updatePolicy: "default-branch",
      },
    };
    const getLocalPackagesResult = {
      core: [],
      dev: [],
      user: [],
      git: [installed],
    };
    t.mock.method(Manager.prototype, "getLocalPackages", () => getLocalPackagesResult);
    const inspectPackageUpdateResult = { name };
    t.mock.method(
      Manager.prototype,
      "inspectPackageUpdate",
      async () => inspectPackageUpdateResult,
    );
    const getAvatarCacheResult = { avatar() {} };
    t.mock.method(Manager.prototype, "getAvatarCache", () => getAvatarCacheResult);
    const gitCheck = Promise.withResolvers();
    const firstCheck = Promise.withResolvers();
    const secondCheck = Promise.withResolvers();
    const pendingChecks = [firstCheck, secondCheck];
    const run = t.mock.method(Manager.prototype, "runProcess", () => {
      pendingChecks.shift()?.resolve();
      return gitCheck.promise;
    });
    const uri = "lumine://config/update";
    let retired, current, observation;
    const release = () => gitCheck.resolve({ stdout: `${latestSha}\tHEAD\n` });

    try {
      const originalView = await lumine.workspace.open(uri);
      await firstCheck.promise;
      retired = originalView.panelsByName.Update;
      assert.equal(run.mock.callCount(), 1);
      const updates = [];
      observation = originalView.packageManager.onDidChangeAvailableUpdates((packs) =>
        updates.push(packs.map(({ latestSha }) => latestSha)),
      );
      const pane = lumine.workspace.paneForItem(originalView);
      assert.equal(await pane.destroyItem(originalView, true), true);
      assert.equal(originalView.destroyed, true);

      const currentView = await lumine.workspace.open(uri);
      await secondCheck.promise;
      current = currentView.panelsByName.Update;
      assert.notEqual(currentView, originalView);
      assert.equal(currentView.packageManager, originalView.packageManager);
      assert.equal(run.mock.callCount(), 2);

      release();
      await Promise.all([retired.loadPromise, current.loadPromise]);

      assert.equal(retired.packageCards.length, 0);
      assert.equal(retired.refs.updatesContainer.childElementCount, 0);
      assert.deepEqual(
        current.packageCards.map(({ pack }) => pack.name),
        [name],
      );
      assert.equal(current.refs.updateCount.textContent, "1");
      assert.deepEqual(updates, [[latestSha]]);
    } finally {
      release();
      await Promise.allSettled([retired?.loadPromise, current?.loadPromise]);
      observation?.dispose();
      retired?.clearCards();
      await lumine.packages.deactivatePackage("settings-view");
    }
  });
});
