const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const fs = require("fs");

const CSON = require("@lumine-code/season");

const PackageManager = require("../../lib/catalog/package-manager");
const ThemesPanel = require("../../lib/panels/themes-panel");
const wait = timeoutPromise;

describe("ThemesPanel", function () {
  let [panel, packageManager, reloadedHandler, themeSubscription] = [];
  const settingsView = null;

  beforeEach(async (t) => {
    lumine.packages.loadPackage("one-theme");
    lumine.packages.packageDirPaths.push(path.join(__dirname, "../../spec/fixtures"));
    lumine.config.set("theme.mode", "dark");
    lumine.config.set("theme.light", ["one-day-ui", "one-day-syntax"]);
    lumine.config.set("theme.dark", ["one-night-ui", "one-night-syntax"]);
    reloadedHandler = t.mock.fn();
    themeSubscription = lumine.themes.onDidChangeActiveThemes(reloadedHandler);
    await lumine.themes.activatePackages();

    await conditionPromise(() => reloadedHandler.mock.callCount() === 1, "themes to be reloaded");

    packageManager = new PackageManager();
    const themeMetadata = CSON.readFileSync(
      path.join(__dirname, "../../spec/fixtures", "a-theme", "package.json"),
    );
    t.mock.method(packageManager, "getFeatured", (_) => Promise.resolve([themeMetadata]));
    panel = new ThemesPanel(settingsView, packageManager);

    // Make updates synchronous
    t.mock.method(panel, "scheduleUpdateThemeConfig", function () {
      return this.updateThemeConfig();
    });
  });

  afterEach(async () => {
    await panel?.destroy();
    panel = null;
    themeSubscription?.dispose();
    if (lumine.packages.isPackageLoaded("a-theme")) {
      await lumine.packages.unloadPackage("a-theme");
    }
    await Promise.resolve(lumine.themes.deactivateThemes());
  }); // Ensure works on promise and non-promise versions

  it("selects the configured mode and theme pairs", function () {
    assert.equal(panel.refs.modeMenu.value, "dark");
    assert.equal(panel.refs.darkUiMenu.value, "one-night-ui");
    assert.equal(panel.refs.darkSyntaxMenu.value, "one-night-syntax");
    assert.equal(panel.refs.lightUiMenu.value, "one-day-ui");
    assert.equal(panel.refs.lightSyntaxMenu.value, "one-day-syntax");
    assert.equal(panel.refs.darkActiveBadge.style.display, "");
    assert.equal(panel.refs.lightActiveBadge.style.display, "none");
  });

  describe("when a UI theme is selected for the active pair", () =>
    it("updates the pair config key and switches the active themes", async () => {
      panel.refs.darkUiMenu.setValue("one-day-ui", { emit: true });
      await conditionPromise(() => reloadedHandler.mock.callCount() === 2);
      assert.deepEqual(lumine.config.get("theme.dark"), ["one-day-ui", "one-night-syntax"]);
      assert.deepEqual(lumine.config.get(lumine.themes.getActiveThemesKeyPath()), [
        "one-day-ui",
        "one-night-syntax",
      ]);
    }));

  describe("when a syntax theme is selected for the inactive pair", () =>
    it("updates the pair config key without switching the active themes", async () => {
      reloadedHandler.mock.resetCalls();
      panel.refs.lightSyntaxMenu.setValue("one-night-syntax", { emit: true });
      await conditionPromise(
        () => lumine.config.get("theme.light")[1] === "one-night-syntax",
        "the light pair to update",
      );
      assert.deepEqual(lumine.config.get("theme.light"), ["one-day-ui", "one-night-syntax"]);
      assert.deepEqual(lumine.config.get(lumine.themes.getActiveThemesKeyPath()), [
        "one-night-ui",
        "one-night-syntax",
      ]);
      assert.equal(reloadedHandler.mock.callCount(), 0);
    }));

  describe("when the theme mode is selected", () =>
    it("updates 'theme.mode' and switches to the matching pair", async () => {
      panel.refs.modeMenu.setValue("light", { emit: true });

      await conditionPromise(() => reloadedHandler.mock.callCount() === 2);
      assert.equal(lumine.config.get("theme.mode"), "light");
      assert.deepEqual(lumine.config.get(lumine.themes.getActiveThemesKeyPath()), [
        "one-day-ui",
        "one-day-syntax",
      ]);
      assert.equal(panel.refs.lightActiveBadge.style.display, "");
      assert.equal(panel.refs.darkActiveBadge.style.display, "none");
    }));

  describe("when the theme pair config keys change", () =>
    it("refreshes the theme menus", async () => {
      reloadedHandler.mock.resetCalls();
      lumine.config.set("theme.dark", ["one-day-ui", "one-day-syntax"]);

      await conditionPromise(() => reloadedHandler.mock.callCount() === 1);

      assert.equal(panel.refs.darkUiMenu.value, "one-day-ui");
      assert.equal(panel.refs.darkSyntaxMenu.value, "one-day-syntax");
    }));

  // `settingsView` is null throughout this file, so the spec that used to sit
  // here called `showPanel` on nothing. What the panel actually owes the
  // settings view is that focusing it puts the cursor in the filter.
  globalThis.describeWithDocumentFocus("when the themes panel is focused", () =>
    it("focuses the search filter", () => {
      globalThis.attachToDOM(panel.element);

      panel.focus();

      assert.ok(panel.refs.filterEditor.element.contains(document.activeElement));
    }),
  );

  describe("theme lists", function () {
    let [installed] = [];
    beforeEach(async (t) => {
      installed = JSON.parse(
        fs.readFileSync(path.join(__dirname, "../../spec/fixtures", "installed.json")),
      );
      t.mock.method(packageManager, "loadCompatiblePackageVersion", function () {});
      const getInstalledResult = Promise.resolve(installed);
      t.mock.method(packageManager, "getInstalled", () => getInstalledResult);
      await panel.destroy();
      panel = new ThemesPanel(settingsView, packageManager);

      await conditionPromise(
        () =>
          packageManager.getInstalled.mock.callCount() === 1 &&
          panel.refs.installedCount.textContent.indexOf("…") < 0,
      );
    });

    it("shows the themes", function () {
      assert.equal(panel.refs.installedCount.textContent.trim(), "1");
      assert.equal(
        panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );

      assert.equal(panel.refs.coreCount.textContent.trim(), "1");
      assert.equal(
        panel.refs.corePackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );

      assert.equal(panel.refs.devCount.textContent.trim(), "1");
      assert.equal(panel.refs.devPackages.querySelectorAll(".package-card:not(.hidden)").length, 1);
    });

    it("shows repository themes as installed themes", function () {
      const packages = panel.filterThemes({
        user: [{ name: "manual-theme", theme: "syntax" }],
        git: [{ name: "repository-theme", theme: "ui", apmInstallSource: { type: "git" } }],
        core: [],
        dev: [],
      });

      assert.deepEqual(
        packages.installed.map(({ name }) => name),
        ["manual-theme", "repository-theme"],
      );
    });

    it("treats packages with a `themes` array as themes", function () {
      const packages = panel.filterThemes({
        user: [],
        git: [],
        core: [
          {
            name: "multi-theme",
            themes: [
              { name: "multi-theme-ui", theme: "ui" },
              { name: "multi-theme-syntax", theme: "syntax" },
            ],
          },
          { name: "not-a-theme", version: "1.0.0" },
          { name: "empty-themes", themes: [] },
        ],
        dev: [],
      });

      assert.deepEqual(
        packages.core.map(({ name }) => name),
        ["multi-theme"],
      );
    });

    it("filters themes by name", async () => {
      panel.refs.filterEditor.setText("user-");
      await wait(panel.refs.filterEditor.getBuffer().stoppedChangingDelay);
      assert.equal(panel.refs.installedCount.textContent.trim(), "1/1");
      assert.equal(
        panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );

      assert.equal(panel.refs.coreCount.textContent.trim(), "0/1");
      assert.equal(
        panel.refs.corePackages.querySelectorAll(".package-card:not(.hidden)").length,
        0,
      );

      assert.equal(panel.refs.devCount.textContent.trim(), "0/1");
      assert.equal(panel.refs.devPackages.querySelectorAll(".package-card:not(.hidden)").length, 0);
    });

    it("retains each directory and the active filter when refreshing theme cards", async () => {
      panel.refs.filterEditor.setText("sunset");
      panel.matchPackages();
      installed.user.push(
        { name: "sunset", theme: "ui", path: "a", directoryName: "a", isShadowed: true },
        { name: "sunset", theme: "ui", path: "z", directoryName: "z" },
        { name: "moon", theme: "syntax" },
      );
      await panel.loadPackages();
      const cards = panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)");
      assert.deepEqual(
        Array.from(cards, (card) => card.querySelector(".package-name").textContent),
        ["sunset", "sunset"],
      );
      assert.ok(!cards[0].classList.contains("is-shadowed"));
      assert.ok(cards[1].classList.contains("is-shadowed"));
      assert.equal(panel.refs.installedCount.textContent, "2/4");
    });

    it("adds newly installed themes to the list", async (t) => {
      t.mock.method(packageManager, "installGitHubPackage", (pack) => {
        const theme = { name: pack.name, theme: "ui" };
        installed.user.push(theme);
        return Promise.resolve(theme);
      });

      assert.equal(panel.refs.installedCount.textContent.trim(), "1");
      assert.equal(
        panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        1,
      );

      packageManager.install({ name: "another-user-theme", theme: "ui" });

      await conditionPromise(() => panel.refs.installedCount.textContent.trim() === "2");
      assert.equal(
        panel.refs.installedPackages.querySelectorAll(".package-card:not(.hidden)").length,
        2,
      );
    });

    it("collapses/expands a sub-section if its header is clicked", function () {
      assert.equal(panel.element.querySelectorAll(".sub-section-heading.has-items").length, 3);
      panel.element
        .querySelector(".sub-section.installed-packages .sub-section-heading.has-items")
        .click();
      assert.ok(
        panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("collapsed"),
      );

      assert.ok(
        !panel.element.querySelector(".sub-section.core-packages").classList.contains("collapsed"),
      );
      assert.ok(
        !panel.element.querySelector(".sub-section.dev-packages").classList.contains("collapsed"),
      );

      panel.element
        .querySelector(".sub-section.installed-packages .sub-section-heading.has-items")
        .click();
      assert.ok(
        !panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("collapsed"),
      );
    });

    it("can collapse and expand any of the sub-sections", function () {
      let heading;
      assert.equal(panel.element.querySelectorAll(".sub-section-heading.has-items").length, 3);

      for (heading of Array.from(
        panel.element.querySelectorAll(".sub-section-heading.has-items"),
      )) {
        heading.click();
      }
      assert.ok(
        panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("collapsed"),
      );
      assert.ok(
        panel.element.querySelector(".sub-section.core-packages").classList.contains("collapsed"),
      );
      assert.ok(
        panel.element.querySelector(".sub-section.dev-packages").classList.contains("collapsed"),
      );

      for (heading of Array.from(
        panel.element.querySelectorAll(".sub-section-heading.has-items"),
      )) {
        heading.click();
      }
      assert.ok(
        !panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("collapsed"),
      );
      assert.ok(
        !panel.element.querySelector(".sub-section.core-packages").classList.contains("collapsed"),
      );
      assert.ok(
        !panel.element.querySelector(".sub-section.dev-packages").classList.contains("collapsed"),
      );
    });

    it("can collapse sub-sections when filtering", async () => {
      panel.refs.filterEditor.setText("user-");
      await wait(panel.refs.filterEditor.getBuffer().stoppedChangingDelay);

      const hasItems = panel.element.querySelectorAll(".sub-section-heading.has-items");
      assert.equal(hasItems.length, 1);
      assert.match(hasItems[0].textContent, /^Installed Themes/);
    });
  });

  describe("when there are no themes", function () {
    beforeEach(async (t) => {
      const installed = {
        dev: [],
        user: [],
        core: [],
      };

      t.mock.method(packageManager, "loadCompatiblePackageVersion", function () {});
      const getInstalledResult2 = Promise.resolve(installed);
      t.mock.method(packageManager, "getInstalled", () => getInstalledResult2);
      await panel.destroy();
      panel = new ThemesPanel(settingsView, packageManager);

      await conditionPromise(
        () =>
          packageManager.getInstalled.mock.callCount() === 1 &&
          panel.refs.installedCount.textContent.indexOf("…") < 0,
      );
    });

    it("has a count of zero in all headings", function () {
      for (let heading of Array.from(panel.element.querySelector(".section-heading-count"))) {
        assert.match(heading.textContent, /^0+$/);
      }
      assert.equal(panel.element.querySelectorAll(".sub-section .icon-paintcan").length, 3);
      assert.equal(
        panel.element.querySelectorAll(".sub-section .icon-paintcan.has-items").length,
        0,
      );
    });

    it("can collapse and expand any of the sub-sections", function () {
      for (let heading of Array.from(panel.element.querySelectorAll(".sub-section-heading"))) {
        heading.click();
      }
      assert.ok(
        !panel.element
          .querySelector(".sub-section.installed-packages")
          .classList.contains("collapsed"),
      );
      assert.ok(
        !panel.element.querySelector(".sub-section.core-packages").classList.contains("collapsed"),
      );
      assert.ok(
        !panel.element.querySelector(".sub-section.dev-packages").classList.contains("collapsed"),
      );
    });

    it("does not allow collapsing on any section when filtering", async () => {
      panel.refs.filterEditor.setText("user-");
      await wait(panel.refs.filterEditor.getBuffer().stoppedChangingDelay);

      for (let heading of Array.from(panel.element.querySelector(".section-heading-count"))) {
        assert.match(heading.textContent, /^(0\/0)+$/);
      }
      assert.equal(panel.element.querySelectorAll(".sub-section .icon-paintcan").length, 3);
      assert.equal(
        panel.element.querySelectorAll(".sub-section .icon-paintcan.has-items").length,
        0,
      );
    });
  });
});
