const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Install Panel publication ownership", () => {
  let panel, settings, manager, client, completions;
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => (resolve = done));
    return { promise, resolve };
  };
  beforeEach(async (t) => {
    for (const name of ["openPath", "openExternal", "openApplication", "showItemInFolder"])
      t.mock.method(lumine.shell, name, async () => {});
    t.mock.method(lumine.application, "openWindow", async () => {});
    const pack = await lumine.packages.activatePackage("settings-view");
    const root = require("node:path").join(pack.path, "lib");
    const PackageManager = require(require("node:path").join(root, "package-manager"));
    const SettingsView = require(require("node:path").join(root, "settings-view"));
    const InstallPanel = require(require("node:path").join(root, "install-panel"));
    manager = new PackageManager();
    completions = [];
    client = {
      hydrateManualSource: t.mock.fn(() => {
        const completion = deferred();
        completions.push(completion);
        return completion.promise;
      }),
      loadAll: t.mock.fn(async () => ({ schemaVersion: 2, packages: [], errors: [] })),
      cancel: () => {},
      mergeInstalledUpdates: () => {},
    };
    const getCatalogClientResult = client;
    t.mock.method(manager, "getCatalogClient", () => getCatalogClientResult);
    const getAvatarCacheResult = { avatar() {} };
    t.mock.method(manager, "getAvatarCache", () => getAvatarCacheResult);
    settings = new SettingsView();
    panel = new InstallPanel(settings, manager);
    globalThis.attachToDOM(panel.element);
  });
  afterEach(async () => {
    for (const completion of completions) completion.resolve({});
    await Promise.resolve();
    await panel?.destroy();
    await settings?.destroy();
    await lumine.packages.deactivatePackage("settings-view");
  });
  const source = (name) => ({ name, installSource: `audit/${name}`, repository: `audit/${name}` });
  describe("catalog transitions", () => {
    const tick = require("../../spec/helpers/test-timers")();
    it("keeps the published page during refresh and skips progress for immediate results", async () => {
      panel.catalogPackages = [source("first")];
      await panel.renderBrowseList();
      const [old] = panel.browsePackageCards;
      const { browseContainer, cancelFetchButton, catalogProgress } = panel.refs;
      const next = source("second");
      client.loadAll.mock.mockImplementation(async (_sources, { onProgress }) => {
        onProgress({ processed: 1, total: 1, errors: 0 });
        return { packages: [next] };
      });
      const refresh = panel.loadCatalog({ refresh: true });
      assert.equal(browseContainer.contains(old.element), true);
      assert.equal(cancelFetchButton.style.display, "none");
      assert.equal(catalogProgress.textContent, "");
      await refresh;
      tick(200);
      assert.equal(cancelFetchButton.style.display, "none");
      assert.equal(old.destroyed, true);
      assert.equal(panel.browsePackageCards[0].pack, next);
      assert.match(catalogProgress.textContent, /1 package/);
    });

    it("keeps cards and restores progress when a delayed refresh fails", async (t) => {
      const notify = t.mock.method(lumine.notifications, "addError", () => ({ dismiss() {} }));
      panel.catalogPackages = [source("cached")];
      await panel.renderBrowseList();
      const [card] = panel.browsePackageCards;
      const { browseContainer, cancelFetchButton, catalogProgress } = panel.refs;
      catalogProgress.textContent = "last fetch";
      const deferred = Promise.withResolvers();
      client.loadAll.mock.mockImplementation(() => deferred.promise);
      const refresh = panel.loadCatalog({ refresh: true });
      tick(199);
      assert.equal(catalogProgress.textContent, "last fetch");
      tick(1);
      assert.equal(catalogProgress.textContent, "Fetching…");
      assert.equal(cancelFetchButton.style.display, "");
      assert.equal(browseContainer.contains(card.element), true);
      deferred.reject(new Error("offline"));
      await refresh;
      assert.equal(notify.mock.callCount(), 1);
      assert.equal(catalogProgress.textContent, "last fetch");
      assert.equal(cancelFetchButton.style.display, "none");
      assert.equal(panel.browsePackageCards[0], card);
    });

    it("retains old rows without their actions until the current search resolves", async () => {
      panel.catalogPackages = [source("first"), source("second")];
      await panel.searchCatalog("first");
      const [old] = panel.catalogPackageCards;
      const { resultsContainer } = panel.refs;
      const pending = Promise.withResolvers();
      panel.catalogPromise = pending.promise;
      const search = panel.searchCatalog("second");
      assert.equal(resultsContainer.contains(old.element), true);
      assert.equal(resultsContainer.inert, true);
      old.onPackUpdated({ ...old.pack, version: "stale" });
      assert.equal(panel.catalogPackages[0].version, undefined);
      pending.resolve();
      await search;
      assert.equal(resultsContainer.inert, false);
      assert.equal(old.destroyed, true);
      assert.equal(panel.catalogPackageCards[0].pack.name, "second");
    });

    it("restores the complete page when a refresh fails after a partial batch", async (t) => {
      t.mock.method(lumine.notifications, "addError", () => ({ dismiss() {} }));
      const cached = source("cached");
      panel.catalogPackages = [cached];
      await panel.renderBrowseList();
      const deferred = Promise.withResolvers();
      client.loadAll.mock.mockImplementation((_sources, { onRecord }) => {
        onRecord(source("partial"));
        return deferred.promise;
      });
      const refresh = panel.loadCatalog({ refresh: true });
      tick(5000);
      assert.equal(panel.browsePackageCards[0].pack.name, "partial");
      deferred.reject(new Error("offline"));
      await refresh;
      assert.equal(panel.browsePackageCards[0].pack, cached);
      assert.equal(panel.catalogPackages.length, 1);
    });
  });
  it("keeps the newer actual manual source card when an older hydration finishes", async () => {
    panel.showGitInstallPackageCard(source("first"));
    panel.showGitInstallPackageCard(source("second"));
    completions[1].resolve({ name: "second", version: "2.0.0", status: "ready" });
    await Promise.resolve();
    await Promise.resolve();
    completions[0].resolve({ name: "first", version: "1.0.0", status: "ready" });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(panel.currentGitPackageCard.pack.installSource, "audit/second");
    assert.ok(panel.refs.resultsContainer.textContent.includes("second"));
  });
  it("keeps an explicitly cleared query clear after a catalog search completes", async () => {
    const completion = deferred();
    panel.catalogPromise = completion.promise;
    panel.catalogPackages = [{ ...source("needle"), keywords: ["needle"], version: "1.0.0" }];
    const searching = panel.searchCatalog("needle");
    panel.clearSearchResults();
    completion.resolve();
    await searching;
    assert.equal(panel.catalogPackageCards.length, 0);
    assert.equal(panel.refs.resultsContainer.children.length, 0);
  });
  it("does not allocate a manual card after the actual panel is destroyed", async (t) => {
    panel.showGitInstallPackageCard(source("late"));
    await panel.destroy();
    const allocate = t.mock.method(panel, "getPackageCardView");
    completions[0].resolve({ name: "late", status: "ready" });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(allocate.mock.callCount(), 0);
  });
  it("does not allocate catalog cards after the actual panel is destroyed", async (t) => {
    const completion = deferred();
    panel.catalogPromise = completion.promise;
    panel.catalogPackages = [{ ...source("needle"), keywords: ["needle"], version: "1.0.0" }];
    const searching = panel.searchCatalog("needle");
    await panel.destroy();
    const allocate = t.mock.method(panel, "getPackageCardView");
    completion.resolve();
    await searching;
    assert.equal(allocate.mock.callCount(), 0);
  });
  it("retires the progressive render timer and copied record callback with the panel", async (t) => {
    const completion = deferred();
    let callbacks;
    client.loadAll.mock.mockImplementation((_sources, options) => {
      callbacks = options;
      return completion.promise;
    });
    const timeout = t.mock.method(window, "setTimeout");
    const clear = t.mock.method(window, "clearTimeout");
    const loading = panel.loadCatalog();
    callbacks.onRecord(source("first"));
    const timerCall = timeout.mock.calls.find((call) => call.arguments[1] === 5000);
    assert.notEqual(timerCall, undefined);
    await panel.destroy();
    assert.equal(
      globalThis.callArgs(clear).some((args) => args[0] === timerCall.returnValue),
      true,
    );
    timeout.mock.resetCalls();
    callbacks.onRecord(source("late"));
    assert.equal(timeout.mock.callCount(), 0);
    completion.resolve({ packages: [], errors: [] });
    await loading;
  });
  it("keeps the manual source surface during progressive catalog hydration", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.after(() => t.mock.timers.reset());
    const completion = deferred();
    let callbacks;
    client.loadAll.mock.mockImplementation((_sources, options) => {
      callbacks = options;
      return completion.promise;
    });
    panel.catalogPackages = [source("previous")];
    await panel.searchCatalog("previous");
    const [previous] = panel.catalogPackageCards;
    const loading = panel.loadCatalog();
    panel.refs.searchEditor.setText("audit/manual");
    panel.showGitInstallPackageCard(source("manual"));
    const card = panel.currentGitPackageCard;
    for (let index = 0; index < 50; index++) callbacks.onRecord(source(`audit-${index}`));
    t.mock.timers.tick(199);
    assert.equal(panel.refs.resultsContainer.contains(previous.element), true);
    assert.equal(panel.refs.resultsContainer.inert, true);
    t.mock.timers.tick(1);
    assert.equal(previous.destroyed, true);
    assert.equal(panel.refs.resultsContainer.inert, false);
    assert.equal(panel.currentGitPackageCard, card);
    assert.equal(panel.refs.resultsContainer.contains(card.element), true);
    completion.resolve({ packages: [], errors: [] });
    await loading;
  });
  it("disposes a card returned after its allocating panel retires", async (t) => {
    const allocate = panel.getPackageCardView.bind(panel);
    let card, destruction;
    t.mock.method(panel, "getPackageCardView", (pack) => {
      destruction = panel.destroy();
      card = allocate(pack);
      t.mock.method(card, "destroy");
      return card;
    });
    await panel.renderCardList(panel.refs.resultsContainer, panel.catalogPackageCards, [
      source("allocated"),
    ]);
    await destruction;
    assert.ok(card.destroy.mock.callCount() > 0);
    assert.equal(panel.catalogPackageCards.length, 0);
  });
  it("finishes captured old-card cleanup when the first real card retires its panel", async (t) => {
    await panel.renderCardList(panel.refs.resultsContainer, panel.catalogPackageCards, [
      source("old-first"),
      source("old-second"),
    ]);
    const [first, second] = panel.catalogPackageCards;
    const destroy = first.destroy.bind(first);
    let destruction;
    t.mock.method(first, "destroy", () => {
      destruction = panel.destroy();
      return destroy();
    });
    t.mock.method(second, "destroy");
    const update = t.mock.method(second, "updateDisabledState");
    await panel.renderCardList(panel.refs.resultsContainer, panel.catalogPackageCards, [
      source("replacement"),
    ]);
    await destruction;
    assert.ok(second.destroy.mock.callCount() > 0);
    assert.equal(second.disposables.disposed, true);
    lumine.config.set("core.disabledPackages", ["old-second"]);
    assert.equal(update.mock.callCount(), 0);
  });
});
