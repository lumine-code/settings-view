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

  it("groups all six selectors in Appearance above the installed themes", () => {
    const chapters = panel.element.querySelectorAll(".chapter");
    assert.deepEqual(
      Array.from(chapters, (chapter) => chapter.querySelector(".panel-title").textContent),
      ["Themes", "Installed Themes"],
    );
    assert.equal(chapters[0].querySelectorAll(".themes-picker-item").length, 6);
    const buttons = chapters[0].querySelectorAll(".active-theme-settings");
    assert.ok(buttons.length > 0);
    for (const button of buttons)
      assert.match(button.getAttribute("aria-label"), / theme settings$/);
    for (const mode of ["light", "dark"]) {
      const pair = chapters[0].querySelector(`[data-setting-key="theme.${mode}"]`);
      assert.deepEqual(
        Array.from(pair.querySelectorAll(".setting-title"), (title) =>
          title.textContent.toLowerCase(),
        ),
        [`${mode} ui theme`, `${mode} syntax theme`],
      );
    }
  });

  it("selects the configured mode and theme pairs", function () {
    assert.equal(panel.refs.modeMenu.value, "dark");
    assert.equal(panel.refs.darkUiMenu.value, "one-night-ui");
    assert.equal(panel.refs.darkSyntaxMenu.value, "one-night-syntax");
    assert.equal(panel.refs.lightUiMenu.value, "one-day-ui");
    assert.equal(panel.refs.lightSyntaxMenu.value, "one-day-syntax");
    assert.equal(panel.refs.darkActiveBadge.style.display, "");
    assert.equal(panel.refs.lightActiveBadge.style.display, "none");
  });

  it("keeps the accent selector in sync with the Appearance setting", () => {
    lumine.config.set("theme.accentSource", "theme");
    panel.refs.accentMenu.setValue("system", { emit: true });
    assert.equal(lumine.config.get("theme.accentSource"), "system");
    lumine.config.set("theme.accentSource", "theme");
    assert.equal(panel.refs.accentMenu.value, "theme");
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
          panel.refs.totalPackages.textContent.indexOf("…") < 0,
      );
    });

    it("shows one alphabetical list with each theme source", () => {
      assert.equal(panel.refs.totalPackages.textContent, "3");
      assert.deepEqual(
        Array.from(panel.refs.cards.querySelectorAll(".inventory-source"), (el) => el.textContent),
        ["Bundled", "Development", "Installed"],
      );
    });
    it("shows repository themes as installed themes", function () {
      const packages = panel.inventory({
        user: [{ name: "manual-theme", theme: "syntax" }],
        git: [{ name: "repository-theme", theme: "ui", apmInstallSource: { type: "git" } }],
        core: [],
        dev: [],
      });

      assert.deepEqual(
        packages.map(({ name }) => name),
        ["manual-theme", "repository-theme"],
      );
    });

    it("treats packages with a `themes` array as themes", function () {
      const packages = panel.inventory({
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
        packages.map(({ name }) => name),
        ["multi-theme"],
      );
    });

    it("filters themes by name", async () => {
      panel.refs.filterEditor.setText("user-");
      await wait(panel.refs.filterEditor.getBuffer().stoppedChangingDelay);
      assert.equal(panel.refs.totalPackages.textContent, "1/3");
      assert.equal(panel.refs.cards.querySelectorAll(".package-card:not(.hidden)").length, 1);
      panel.selectSource("bundled");
      assert.equal(panel.refs.totalPackages.textContent, "0/3");
      assert.equal(panel.refs.empty.hidden, false);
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
      const cards = panel.refs.cards.querySelectorAll(".package-card:not(.hidden)");
      assert.deepEqual(
        Array.from(cards, (card) => card.querySelector(".package-name").textContent),
        ["sunset", "sunset"],
      );
      assert.ok(!cards[0].classList.contains("is-shadowed"));
      assert.ok(cards[1].classList.contains("is-shadowed"));
      assert.equal(panel.refs.totalPackages.textContent, "2/6");
    });

    it("adds newly installed themes to the list", async (t) => {
      t.mock.method(packageManager, "installGitHubPackage", (pack) => {
        const theme = { name: pack.name, theme: "ui" };
        installed.user.push(theme);
        return Promise.resolve(theme);
      });

      assert.equal(panel.refs.totalPackages.textContent, "3");
      packageManager.install({ name: "another-user-theme", theme: "ui" });

      await conditionPromise(() => panel.refs.totalPackages.textContent === "4");
      assert.equal(panel.refs.cards.querySelectorAll(".package-card:not(.hidden)").length, 4);
    });

    it("filters the single list by source without changing theme mode", () => {
      const mode = lumine.config.get("theme.mode");
      for (const button of panel.refs.sources.children) {
        button.click();
        assert.equal(
          panel.refs.cards.querySelectorAll(".package-card:not(.hidden)").length,
          button.dataset.source === "all" ? 3 : 1,
        );
      }
      assert.equal(lumine.config.get("theme.mode"), mode);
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
          panel.refs.totalPackages.textContent.indexOf("…") < 0,
      );
    });

    it("shows a single empty state without empty chapters", () => {
      assert.equal(panel.refs.totalPackages.textContent, "0");
      assert.equal(panel.refs.empty.hidden, false);
      assert.equal(panel.element.querySelectorAll(".sub-section").length, 0);
      panel.refs.filterEditor.setText("user-");
      panel.matchPackages();
      assert.equal(panel.refs.totalPackages.textContent, "0/0");
      assert.equal(panel.refs.empty.hidden, false);
    });
  });
});
