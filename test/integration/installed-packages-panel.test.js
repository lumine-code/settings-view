const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const tick = require("../../spec/helpers/test-timers")();

const path = require("path");

const fs = require("node:fs");
const InstalledPackagesPanel = require("../../lib/panels/installed-packages-panel");
const PackageManager = require("../../lib/catalog/package-manager");
const SettingsView = require("../../lib/settings-view");

describe("InstalledPackagesPanel", function () {
  let fixture;
  const visible = () =>
    Array.from(
      fixture.panel.refs.cards.querySelectorAll(".package-card:not(.hidden) .package-name"),
      (e) => e.textContent,
    );

  beforeEach(() => {
    fixture = {};
  });
  afterEach(async function () {
    await fixture.panel?.destroy();
    await fixture.settingsView?.destroy();
  });
  describe("when the packages are loading", () =>
    it("filters packages by name once they have loaded", async function (t) {
      const settingsView = (fixture.settingsView = new SettingsView());
      fixture.packageManager = new PackageManager();
      fixture.installed = JSON.parse(
        fs.readFileSync(path.join(__dirname, "../../spec/fixtures", "installed.json")),
      );
      const getOutdatedResult = new Promise(function () {});
      t.mock.method(fixture.packageManager, "getOutdated", () => getOutdatedResult);
      t.mock.method(fixture.packageManager, "loadCompatiblePackageVersion", function () {});
      const getInstalledResult = Promise.resolve(fixture.installed);
      t.mock.method(fixture.packageManager, "getInstalled", () => getInstalledResult);
      fixture.panel = new InstalledPackagesPanel(settingsView, fixture.packageManager);
      assert.equal(fixture.panel.refs.sources.getAttribute("aria-label"), "Filter by source");
      assert.equal(
        fixture.panel.refs.sources.querySelector("[data-source=all]").getAttribute("aria-pressed"),
        "true",
      );
      assert.equal(
        fixture.panel.element.querySelector(".section-heading-refresh").getAttribute("aria-label"),
        "Refresh installed " + fixture.panel.kind,
      );
      fixture.panel.refs.filterEditor.setText("user-");
      tick(fixture.panel.refs.filterEditor.getBuffer().stoppedChangingDelay);

      await conditionPromise(() => {
        return (
          fixture.packageManager.getInstalled.mock.callCount() === 1 &&
          fixture.panel.refs.totalPackages.textContent.indexOf("…") < 0
        );
      });

      assert.equal(fixture.panel.refs.totalPackages.textContent, "1/3");
      assert.deepEqual(visible(), ["user-package"]);
    }));

  describe("when the packages have finished loading", function () {
    beforeEach(async function (t) {
      const settingsView = (fixture.settingsView = new SettingsView());
      fixture.packageManager = new PackageManager();
      fixture.installed = JSON.parse(
        fs.readFileSync(path.join(__dirname, "../../spec/fixtures", "installed.json")),
      );
      const getOutdatedResult2 = new Promise(function () {});
      t.mock.method(fixture.packageManager, "getOutdated", () => getOutdatedResult2);
      t.mock.method(fixture.packageManager, "loadCompatiblePackageVersion", function () {});
      const getInstalledResult2 = Promise.resolve(fixture.installed);
      t.mock.method(fixture.packageManager, "getInstalled", () => getInstalledResult2);
      fixture.panel = new InstalledPackagesPanel(settingsView, fixture.packageManager);

      await conditionPromise(() => {
        return (
          fixture.packageManager.getInstalled.mock.callCount() === 1 &&
          fixture.panel.refs.totalPackages.textContent.indexOf("…") < 0
        );
      });
    });

    it("orders all sources together and identifies their origin", () => {
      assert.deepEqual(visible(), ["core-package", "dev-package", "user-package"]);
      assert.equal(fixture.panel.refs.totalPackages.textContent, "3");
      assert.deepEqual(
        Array.from(
          fixture.panel.refs.cards.querySelectorAll(".inventory-source"),
          (e) => e.textContent,
        ),
        ["Bundled", "Development", "Installed"],
      );
    });

    it("focuses the filter without scrolling", (t) => {
      const focus = t.mock.method(fixture.panel.refs.filterEditor.element, "focus", () => {});
      fixture.panel.focus();
      globalThis.assertCalledWith(focus, { preventScroll: true });
    });

    it("does not rebuild unchanged cards when an empty update check repeats", (t) => {
      const card = fixture.panel.itemViews.getViews()[0];
      const update = t.mock.method(card, "updateInterfaceState");
      fixture.panel.displayPackageUpdates([]);
      assert.equal(update.mock.callCount(), 0);
      card.displayAvailableUpdate("2.0.0");
      update.mock.resetCalls();
      fixture.panel.displayPackageUpdates([]);
      assert.equal(update.mock.callCount(), 1);
      assert.equal(card.newVersion, null);
    });

    it("publishes a complete package list with one update", async function (t) {
      const packages = {
        core: [],
        dev: [],
        git: [],
        user: Array.from({ length: 21 }, (_value, index) => ({
          name: `user-package-${index}`,
          version: "1.0.0",
        })),
      };
      const mockResult = Promise.resolve(packages);
      fixture.packageManager.getInstalled.mock.mockImplementation(() => mockResult);
      const setItems = t.mock.method(fixture.panel.items, "setItems");

      await fixture.panel.loadPackages();
      assert.equal(fixture.panel.refs.totalPackages.textContent.trim(), "21");

      assert.equal(setItems.mock.callCount(), 1);
      assert.equal(setItems.mock.calls.at(-1).arguments[0].length, 21);
    });

    it("shows repository installs as installed packages", function () {
      const packages = fixture.panel.inventory({
        user: [{ name: "manual-package" }],
        git: [{ name: "repository-package", apmInstallSource: { type: "git" } }],
        core: [],
        dev: [],
      });

      assert.deepEqual(
        packages.map(({ name }) => name),
        ["manual-package", "repository-package"],
      );
    });

    it("intersects text and source filters and keeps the selected source on refresh", async () => {
      const panel = fixture.panel;
      for (const [tier, name] of [
        ["dev", "dev-package"],
        ["bundled", "core-package"],
        ["installed", "user-package"],
      ]) {
        const button = panel.refs.sources.querySelector('[data-source="' + tier + '"]');
        button.click();
        assert.equal(button.getAttribute("aria-pressed"), "true");
        assert.deepEqual(visible(), [name]);
      }
      panel.refs.filterEditor.setText("dev-");
      tick(panel.refs.filterEditor.getBuffer().getStoppedChangingDelay());
      assert.deepEqual(visible(), []);
      assert.equal(panel.refs.empty.hidden, false);
      await panel.loadPackages();
      assert.equal(panel.source, "installed");
      panel.refs.sources.querySelector('[data-source="all"]').click();
      assert.deepEqual(visible(), ["dev-package"]);
      assert.equal(panel.refs.empty.hidden, true);
    });

    it("adds newly installed packages to the list", async () => {
      assert.equal(visible().length, 3);
      fixture.installed.user.push({ name: "another-user-package" });
      fixture.packageManager.emitter.emit("package-installed", {
        pack: { name: "another-user-package" },
      });

      tick(InstalledPackagesPanel.loadPackagesDelay());
      await timeoutPromise(1);
      assert.equal(fixture.panel.refs.totalPackages.textContent, "4");
      assert.equal(visible().length, 4);
    });

    it("orders inserted and refreshed cards like a fresh opening, keeping unchanged cards", async function (t) {
      const pack = (name, description = name) => ({
        name,
        path: name,
        description,
        version: "1.0.0",
      });
      const names = () =>
        Array.from(
          fixture.panel.refs.cards.querySelectorAll(".package-name"),
          (element) => element.textContent,
        );
      fixture.installed.core = [];
      fixture.installed.dev = [];
      let disabled = "alpha";
      t.mock.method(lumine.packages, "isPackageDisabled", (name) => name === disabled);
      fixture.installed.user = [pack("charlie"), pack("alpha"), pack("bravo")];
      await fixture.panel.loadPackages();
      assert.deepEqual(names(), ["alpha", "bravo", "charlie"]);
      const findCard = (name) =>
        fixture.panel.itemViews.getViews().find((card) => card.pack.name === name);
      const bravo = findCard("bravo");
      fixture.installed.user.push(pack("delta"));
      await fixture.panel.loadPackages();
      assert.deepEqual(names(), ["alpha", "bravo", "charlie", "delta"]);
      disabled = "charlie";
      fixture.installed.user = [
        pack("delta", "New description"),
        pack("bravo"),
        pack("alpha"),
        pack("charlie"),
      ];
      await fixture.panel.loadPackages();
      assert.deepEqual(names(), ["alpha", "bravo", "charlie", "delta"]);
      assert.equal(findCard("bravo"), bravo);
      assert.equal(findCard("delta").refs.packageDescription.textContent, "New description");
    });

    it("observes additions to and removals from the shared update state", function (t) {
      const card = fixture.panel.itemViews
        .getViews()
        .find((view) => view.pack.name === "user-package");
      card.pack.repository = "owner/user-package";
      card.pack.apmInstallSource = {
        type: "git",
        origin: "github.com/owner/user-package",
      };
      const display = t.mock.method(card, "displayAvailableUpdate", () => {});
      const clear = t.mock.method(card, "clearAvailableUpdate", () => {});
      const update = {
        name: "user-package",
        repository: "owner/user-package",
        latestVersion: "2.0.0",
        latestSha: "a".repeat(40),
      };

      fixture.packageManager.replaceAvailableUpdates([update]);
      globalThis.assertCalledWith(display, update);

      fixture.packageManager.replaceAvailableUpdates([]);
      assert.ok(clear.mock.callCount() > 0);
    });

    it("cancels a scheduled reload when destroyed", function () {
      fixture.packageManager.emitter.emit("package-installed", {
        pack: { name: "another-user-package" },
      });

      fixture.panel.destroy();
      tick(InstalledPackagesPanel.loadPackagesDelay());

      assert.equal(fixture.packageManager.getInstalled.mock.callCount(), 1);
    });

    it("keeps uninstalled packages visible without rebuilding the list", async function (t) {
      assert.ok(visible().includes("user-package"));
      t.mock.method(fixture.panel, "loadPackages");
      fixture.installed.user = [];
      fixture.packageManager.emitter.emit("package-uninstalled", {
        pack: { name: "user-package" },
      });

      tick(InstalledPackagesPanel.loadPackagesDelay());
      await timeoutPromise(1);
      // The list is not rebuilt; the card stays in place (the card itself
      // switches to the not-installed state).
      assert.equal(fixture.panel.loadPackages.mock.callCount(), 0);
      assert.ok(visible().includes("user-package"));
    });

    it("keeps the active copy first when the same name occurs in different sources", async () => {
      fixture.installed.dev = [{ name: "same", path: "dev" }];
      fixture.installed.core = [{ name: "same", path: "bundle", isShadowed: true }];
      fixture.installed.user = [];
      await fixture.panel.loadPackages();
      assert.deepEqual(visible(), ["same", "same"]);
      const [winner, copy] = fixture.panel.itemViews.getViews();
      assert.equal(winner.sourceLabel, "Development");
      assert.equal(copy.isShadowed, true);
      fixture.panel.selectSource("bundled");
      assert.equal(visible().length, 1);
      assert.equal(copy.element.classList.contains("hidden"), false);
    });
    it("keeps every source reachable with no packages or matches", async () => {
      fixture.installed.dev = [];
      fixture.installed.core = [];
      fixture.installed.user = [];
      await fixture.panel.loadPackages();
      const p = fixture.panel;
      assert.equal(p.refs.totalPackages.textContent, "0");
      for (const button of p.refs.sources.children) {
        button.click();
        assert.equal(p.refs.empty.hidden, false);
        assert.equal(visible().length, 0);
      }
      p.refs.filterEditor.setText("user-");
      p.matchPackages();
      assert.equal(p.refs.totalPackages.textContent, "0/0");
      assert.equal(p.element.querySelectorAll(".sub-section").length, 0);
    });
  });
});
