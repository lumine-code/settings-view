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
      fixture.panel.refs.filterEditor.setText("user-");
      tick(fixture.panel.refs.filterEditor.getBuffer().stoppedChangingDelay);

      await conditionPromise(() => {
        return (
          fixture.packageManager.getInstalled.mock.callCount() === 1 &&
          fixture.panel.refs.installedCount.textContent.indexOf("…") < 0
        );
      });

      assert.equal(fixture.panel.refs.installedCount.textContent.trim(), "1/1");
      assert.equal(
        fixture.panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );

      assert.equal(fixture.panel.refs.coreCount.textContent.trim(), "0/1");
      assert.equal(
        fixture.panel.refs.corePackages.querySelectorAll(".package-card:not(.hidden)").length,
        0,
      );

      assert.equal(fixture.panel.refs.devCount.textContent.trim(), "0/1");
      assert.equal(
        fixture.panel.refs.devPackages.querySelectorAll(".package-card:not(.hidden)").length,
        0,
      );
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
          fixture.panel.refs.installedCount.textContent.indexOf("…") < 0
        );
      });
    });

    it("shows packages", function () {
      assert.equal(fixture.panel.refs.installedCount.textContent.trim(), "1");
      assert.equal(
        fixture.panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );

      assert.equal(fixture.panel.refs.coreCount.textContent.trim(), "1");
      assert.equal(
        fixture.panel.refs.corePackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );

      assert.equal(fixture.panel.refs.devCount.textContent.trim(), "1");
      assert.equal(
        fixture.panel.refs.devPackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );
    });

    it("focuses the filter without hiding the package sections or scrolling", function (t) {
      const sections = [
        fixture.panel.refs.installedPackagesHeader.parentElement,
        fixture.panel.refs.corePackagesHeader.parentElement,
        fixture.panel.refs.devPackagesHeader.parentElement,
      ];
      const focus = t.mock.method(fixture.panel.refs.filterEditor.element, "focus", (options) => {
        assert.deepEqual(options, { preventScroll: true });
        assert.equal(
          sections.every((section) => section.style.display === ""),
          true,
        );
      });

      fixture.panel.focus();

      assert.ok(focus.mock.callCount() > 0);
      assert.equal(
        sections.every((section) => section.style.display === ""),
        true,
      );
    });

    it("does not rebuild unchanged cards when an empty update check repeats", (t) => {
      const card = fixture.panel.itemViews.installed.getViews()[0];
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
      const setItems = t.mock.method(fixture.panel.items.installed, "setItems");

      await fixture.panel.loadPackages();
      assert.equal(fixture.panel.refs.installedCount.textContent.trim(), "21");

      assert.equal(setItems.mock.callCount(), 1);
      assert.equal(setItems.mock.calls.at(-1).arguments[0].length, 21);
    });

    it("shows repository installs as installed packages", function () {
      const packages = fixture.panel.filterPackages({
        user: [{ name: "manual-package" }],
        git: [{ name: "repository-package", apmInstallSource: { type: "git" } }],
        core: [],
        dev: [],
      });

      assert.deepEqual(
        packages.installed.map(({ name }) => name),
        ["manual-package", "repository-package"],
      );
    });

    it("filters packages by name", function () {
      fixture.panel.refs.filterEditor.setText("user-");
      tick(fixture.panel.refs.filterEditor.getBuffer().stoppedChangingDelay);
      assert.equal(fixture.panel.refs.installedCount.textContent.trim(), "1/1");
      assert.equal(
        fixture.panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );

      assert.equal(fixture.panel.refs.coreCount.textContent.trim(), "0/1");
      assert.equal(
        fixture.panel.refs.corePackages.querySelectorAll(".package-card:not(.hidden)").length,
        0,
      );

      assert.equal(fixture.panel.refs.devCount.textContent.trim(), "0/1");
      assert.equal(
        fixture.panel.refs.devPackages.querySelectorAll(".package-card:not(.hidden)").length,
        0,
      );
    });

    it("adds newly installed packages to the list", async function () {
      assert.equal(fixture.panel.refs.installedCount.textContent.trim(), "1");
      assert.equal(
        fixture.panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );

      fixture.installed.user.push({ name: "another-user-package" });
      fixture.packageManager.emitter.emit("package-installed", {
        pack: { name: "another-user-package" },
      });

      tick(InstalledPackagesPanel.loadPackagesDelay());
      await timeoutPromise(1);
      assert.equal(fixture.panel.refs.installedCount.textContent.trim(), "2");
      assert.equal(
        fixture.panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        2,
      );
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
          fixture.panel.refs.installedPackages.querySelectorAll(".package-name"),
          (element) => element.textContent,
        );
      let disabled = "alpha";
      t.mock.method(lumine.packages, "isPackageDisabled", (name) => name === disabled);
      fixture.installed.user = [pack("charlie"), pack("alpha"), pack("bravo")];
      await fixture.panel.loadPackages();
      assert.deepEqual(names(), ["bravo", "charlie", "alpha"]);
      const findCard = (name) =>
        fixture.panel.itemViews.installed.getViews().find((card) => card.pack.name === name);
      const bravo = findCard("bravo");
      fixture.installed.user.push(pack("delta"));
      await fixture.panel.loadPackages();
      assert.deepEqual(names(), ["bravo", "charlie", "delta", "alpha"]);
      disabled = "charlie";
      fixture.installed.user = [
        pack("delta", "New description"),
        pack("bravo"),
        pack("alpha"),
        pack("charlie"),
      ];
      await fixture.panel.loadPackages();
      assert.deepEqual(names(), ["alpha", "bravo", "delta", "charlie"]);
      assert.equal(findCard("bravo"), bravo);
      assert.equal(findCard("delta").refs.packageDescription.textContent, "New description");
    });

    it("observes additions to and removals from the shared update state", function (t) {
      const card = fixture.panel.itemViews.installed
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
      assert.equal(fixture.panel.refs.installedCount.textContent.trim(), "1");
      assert.equal(
        fixture.panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );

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
      assert.equal(
        fixture.panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );
    });
  });

  describe("expanding and collapsing sub-sections", function () {
    beforeEach(async function (t) {
      const settingsView = (fixture.settingsView = new SettingsView());
      fixture.packageManager = new PackageManager();
      fixture.installed = JSON.parse(
        fs.readFileSync(path.join(__dirname, "../../spec/fixtures", "installed.json")),
      );
      const getOutdatedResult3 = new Promise(function () {});
      t.mock.method(fixture.packageManager, "getOutdated", () => getOutdatedResult3);
      t.mock.method(fixture.packageManager, "loadCompatiblePackageVersion", function () {});
      const getInstalledResult3 = Promise.resolve(fixture.installed);
      t.mock.method(fixture.packageManager, "getInstalled", () => getInstalledResult3);
      fixture.panel = new InstalledPackagesPanel(settingsView, fixture.packageManager);

      await conditionPromise(() => {
        return (
          fixture.packageManager.getInstalled.mock.callCount() === 1 &&
          fixture.panel.refs.installedCount.textContent.indexOf("…") < 0
        );
      });
    });

    it("collapses and expands a sub-section if its header is clicked", function () {
      fixture.panel.element
        .querySelector(".sub-section.installed-packages .sub-section-heading")
        .click();
      assert.ok(
        fixture.panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("collapsed"),
      );

      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.core-packages")
          .classList.contains("collapsed"),
      );
      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.dev-packages")
          .classList.contains("collapsed"),
      );

      fixture.panel.element
        .querySelector(".sub-section.installed-packages .sub-section-heading")
        .click();
      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("collapsed"),
      );
    });

    it("can collapse and expand any of the sub-sections", function () {
      let element;
      assert.equal(
        fixture.panel.element.querySelectorAll(".sub-section-heading.has-items").length,
        3,
      );

      for (element of Array.from(
        fixture.panel.element.querySelectorAll(".sub-section-heading.has-items"),
      )) {
        element.click();
      }

      assert.ok(
        fixture.panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("collapsed"),
      );
      assert.ok(
        fixture.panel.element
          .querySelector(".sub-section.core-packages")
          .classList.contains("collapsed"),
      );
      assert.ok(
        fixture.panel.element
          .querySelector(".sub-section.dev-packages")
          .classList.contains("collapsed"),
      );

      for (element of Array.from(
        fixture.panel.element.querySelectorAll(".sub-section-heading.has-items"),
      )) {
        element.click();
      }

      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("collapsed"),
      );
      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.core-packages")
          .classList.contains("collapsed"),
      );
      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.dev-packages")
          .classList.contains("collapsed"),
      );
    });

    it("can collapse sub-sections when filtering", function () {
      fixture.panel.refs.filterEditor.setText("user-");
      tick(fixture.panel.refs.filterEditor.getBuffer().stoppedChangingDelay);

      const hasItems = fixture.panel.element.querySelectorAll(".sub-section-heading.has-items");
      assert.equal(hasItems.length, 1);
      assert.match(hasItems[0].textContent, /Installed Packages/);
    });

    it("marks the sub-sections a filter empties, and unmarks them again", function () {
      fixture.panel.refs.filterEditor.setText("user-");
      tick(fixture.panel.refs.filterEditor.getBuffer().stoppedChangingDelay);

      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("empty"),
      );
      assert.ok(
        fixture.panel.element
          .querySelector(".sub-section.core-packages")
          .classList.contains("empty"),
      );
      assert.ok(
        fixture.panel.element
          .querySelector(".sub-section.dev-packages")
          .classList.contains("empty"),
      );

      fixture.panel.refs.filterEditor.setText("");
      tick(fixture.panel.refs.filterEditor.getBuffer().stoppedChangingDelay);

      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.core-packages")
          .classList.contains("empty"),
      );
      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.dev-packages")
          .classList.contains("empty"),
      );
    });
  });

  describe("when there are no packages", function () {
    beforeEach(async function (t) {
      const settingsView = (fixture.settingsView = new SettingsView());
      fixture.packageManager = new PackageManager();
      fixture.installed = {
        dev: [],
        user: [],
        core: [],
      };
      const getOutdatedResult4 = new Promise(function () {});
      t.mock.method(fixture.packageManager, "getOutdated", () => getOutdatedResult4);
      t.mock.method(fixture.packageManager, "loadCompatiblePackageVersion", function () {});
      const getInstalledResult4 = Promise.resolve(fixture.installed);
      t.mock.method(fixture.packageManager, "getInstalled", () => getInstalledResult4);
      fixture.panel = new InstalledPackagesPanel(settingsView, fixture.packageManager);

      await conditionPromise(() => {
        return (
          fixture.packageManager.getInstalled.mock.callCount() === 1 &&
          fixture.panel.refs.installedCount.textContent.indexOf("…") < 0
        );
      });
    });

    it("has a count of zero in all headings", function () {
      assert.match(
        fixture.panel.element.querySelector(".section-heading-count").textContent,
        /^0+$/,
      );
      assert.equal(fixture.panel.element.querySelectorAll(".sub-section .icon-package").length, 3);
      assert.equal(
        fixture.panel.element.querySelectorAll(".sub-section .icon-package.has-items").length,
        0,
      );
    });

    it("marks every sub-section empty", function () {
      assert.ok(
        fixture.panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("empty"),
      );
      assert.ok(
        fixture.panel.element
          .querySelector(".sub-section.core-packages")
          .classList.contains("empty"),
      );
      assert.ok(
        fixture.panel.element
          .querySelector(".sub-section.dev-packages")
          .classList.contains("empty"),
      );
    });

    it("can not collapse and expand any of the sub-sections", function () {
      let element;
      for (element of Array.from(
        fixture.panel.element.querySelectorAll(".sub-section .icon-package"),
      )) {
        element.click();
      }

      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("collapsed"),
      );
      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.core-packages")
          .classList.contains("collapsed"),
      );
      assert.ok(
        !fixture.panel.element
          .querySelector(".sub-section.dev-packages")
          .classList.contains("collapsed"),
      );
    });

    it("does not allow collapsing on any section when filtering", function () {
      fixture.panel.refs.filterEditor.setText("user-");
      tick(fixture.panel.refs.filterEditor.getBuffer().stoppedChangingDelay);

      assert.match(
        fixture.panel.element.querySelector(".section-heading-count").textContent,
        /^(0\/0)+$/,
      );
      assert.equal(fixture.panel.element.querySelectorAll(".sub-section .icon-package").length, 3);
      assert.equal(
        fixture.panel.element.querySelectorAll(".sub-section .icon-paintcan.has-items").length,
        0,
      );
    });
  });
});
