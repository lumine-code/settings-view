const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
/*
 * decaffeinate suggestions:
 * DS101: Remove unnecessary use of Array.from
 * DS102: Remove unnecessary code created because of implicit returns
 * DS104: Avoid inline assignments
 * DS207: Consider shorter variations of null checks
 * Full docs: https://github.com/decaffeinate/decaffeinate/blob/master/docs/suggestions.md
 */

const path = require("path");
const fs = require("fs");
const PackageDetailView = require("../../lib/package-detail-view");
const PackageManager = require("../../lib/package-manager");
const SettingsView = require("../../lib/settings-view");
const PackageKeymapView = require("../../lib/package-keymap-view");
const PackageSnippetsView = require("../../lib/package-snippets-view");
const _ = require("@lumine-code/underscore-plus");

const { Disposable } = require("lumine");

const languageFixture = path.join(__dirname, "../../spec/fixtures", "language-test");

function fixtureSnippetsProvider(getUserSnippetsPath) {
  const snippets = ["bar.json", "foo.json"].map((filename) => {
    const name = path.join(languageFixture, "snippets", filename);
    const snippets = {};
    for (const [selector, entries] of Object.entries(JSON.parse(fs.readFileSync(name, "utf8")))) {
      for (const [name, entry] of Object.entries(entries)) {
        snippets[name] = { ...entry, name, selector, packageName: "language-test" };
      }
    }
    return { name, properties: { snippets } };
  });
  const service = {
    bundledSnippetsLoaded: () => true,
    onDidLoadSnippets: () => new Disposable(),
    getUnparsedSnippets: () => snippets,
    getUserSnippetsPath,
  };
  return {
    observe(callback) {
      callback(service);
      return new Disposable();
    },
  };
}

describe("InstalledPackageView", function () {
  let packageCard;
  beforeEach((t) => {
    t.mock.method(PackageManager.prototype, "loadCompatiblePackageVersion", () => {});
  });

  it("displays the grammars registered by the package", async (t) => {
    await lumine.packages.activatePackage(
      path.join(__dirname, "../../spec/fixtures", "language-test"),
    );

    const pack = lumine.packages.getActivePackage("language-test");
    const getGrammarsResult = [
      {
        name: "A Grammar",
        scopeName: "source.a",
        type: "tree-sitter",
        packageName: pack.name,
        fileTypes: [".a", ".aa", "a"],
      },
      {
        name: "B Grammar",
        scopeName: "source.b",
        type: "tree-sitter",
        packageName: pack.name,
      },
      {
        scopeName: "source.c",
        type: "tree-sitter",
        packageName: pack.name,
      },
    ];
    t.mock.method(lumine.grammars, "getGrammars", () => getGrammarsResult);
    const view = new PackageDetailView(pack, new SettingsView(), new PackageManager());
    const settingsPanels = view.element.querySelectorAll(".package-grammars .settings-panel");

    await conditionPromise(
      () => Array.from(settingsPanels).reduce((total, s) => total + s.children.length, 0) === 2,
      "both grammar panels to render",
    );

    assert.equal(settingsPanels[0].querySelector(".grammar-scope").textContent, "Scope: source.a");
    assert.equal(
      settingsPanels[0].querySelector(".grammar-filetypes").textContent,
      "File Types: .a, .aa, a",
    );

    assert.equal(settingsPanels[1].querySelector(".grammar-scope").textContent, "Scope: source.b");
    assert.equal(settingsPanels[1].querySelector(".grammar-filetypes").textContent, "File Types: ");

    assert.equal(settingsPanels[2], undefined);
  });

  describe("with registered snippets", () => {
    let pack, view, snippetsProvider;
    let userSnippetsPath;

    beforeEach(async () => {
      pack = await lumine.packages.activatePackage(languageFixture);
      view = null;
      userSnippetsPath = "snippets.json";
      snippetsProvider = fixtureSnippetsProvider(() => userSnippetsPath);
    });

    afterEach(() => view?.destroy());

    it("displays the trigger, command, name and scope for each snippet", async () => {
      view = new PackageDetailView(
        pack,
        new SettingsView(),
        new PackageManager(),
        snippetsProvider,
      );
      await Promise.resolve();
      const table = view.element.querySelector(".package-snippets-table");
      const rows = Array.from(table.querySelectorAll("tbody tr"));
      const details = rows.map((row) =>
        Array.from(row.cells)
          .slice(0, 4)
          .map((cell) => cell.textContent),
      );

      assert.deepEqual(details, [
        ["b", "language-test:sample-command", "BAR", ".source.b"],
        ["f", "", "FOO", ".source.a, .source.aa"],
      ]);
      assert.equal(table.tHead.rows[0].cells[1].style.display, "");
    });

    it("shows a tooltip with the snippet body", async () => {
      view = new PackageDetailView(
        pack,
        new SettingsView(),
        new PackageManager(),
        snippetsProvider,
      );
      globalThis.attachToDOM(view.element);
      const tooltip = () => document.querySelector(".snippet-body-tooltip");
      await Promise.resolve();

      assert.ok(!(tooltip() instanceof HTMLElement));
      view.element.querySelector(".snippet-view-btn").click();

      assert.ok(tooltip()?.textContent.includes("bar?\nline two"));
    });

    it("copies a snippet as a JSON property fragment for a JSON snippets file", async (t) => {
      view = new PackageSnippetsView(pack, snippetsProvider);
      t.mock.method(lumine.clipboard, "write", () => {});
      await Promise.resolve();

      view.element.querySelector(".snippet-copy-btn").click();
      const text = lumine.clipboard.write.mock.calls.at(-1).arguments[0];

      assert.deepEqual(JSON.parse(`{${text}}`), {
        ".source.b": {
          BAR: { prefix: "b", command: "sample-command", body: "bar?\nline two" },
        },
      });
    });

    it("copies a snippet as CSON for a CSON snippets file", async (t) => {
      userSnippetsPath = "snippets.cson";
      view = new PackageSnippetsView(pack, snippetsProvider);
      t.mock.method(lumine.clipboard, "write", () => {});
      await Promise.resolve();

      view.element.querySelector(".snippet-copy-btn").click();
      const text = lumine.clipboard.write.mock.calls.at(-1).arguments[0];

      assert.deepEqual(require("@lumine-code/season").parse(text), {
        ".source.b": {
          BAR: { prefix: "b", command: "sample-command", body: "bar?\nline two" },
        },
      });
    });

    it("dims the snippets and updates the disabled packages when toggled", () => {
      view = new PackageSnippetsView(pack, snippetsProvider);
      globalThis.attachToDOM(view.element);

      view.refs.snippetToggle.click();

      assert.equal(view.refs.snippetToggle.checked, false);
      assert.ok(lumine.config.get("core.packagesWithSnippetsDisabled").includes("language-test"));
      assert.equal(view.refs.snippets.classList.contains("text-subtle"), true);

      view.refs.snippetToggle.click();

      assert.equal(view.refs.snippetToggle.checked, true);
      assert.ok(
        !(lumine.config.get("core.packagesWithSnippetsDisabled") || []).includes("language-test"),
      );
      assert.equal(view.refs.snippets.classList.contains("text-subtle"), false);
    });
  });

  it("does not display keybindings from other platforms", async () => {
    let keybindingsTable;
    await lumine.packages.activatePackage(
      path.join(__dirname, "../../spec/fixtures", "language-test"),
    );

    const pack = lumine.packages.getActivePackage("language-test");
    const view = new PackageDetailView(pack, new SettingsView(), new PackageManager());
    keybindingsTable = view.element.querySelector(".package-keymap-table tbody");
    assert.equal(keybindingsTable.children.length, 1);
  });

  describe("when the keybindings toggle is clicked", () =>
    it("sets the packagesWithKeymapsDisabled config to include the package name", async () => {
      await lumine.packages.activatePackage(
        path.join(__dirname, "../../spec/fixtures", "language-test"),
      );

      let keybindingRows;
      const pack = lumine.packages.getActivePackage("language-test");
      const card = new PackageKeymapView(pack);
      globalThis.attachToDOM(card.element);

      card.refs.keybindingToggle.click();
      assert.equal(card.refs.keybindingToggle.checked, false);
      let disabledKeymapsPackages = lumine.config.get("core.packagesWithKeymapsDisabled") || [];
      assert.equal(_.include(disabledKeymapsPackages, "language-test"), true);

      if (lumine.keymaps.build) {
        keybindingRows = card.element.querySelectorAll(
          ".package-keymap-table tbody.text-subtle tr",
        );
        assert.equal(keybindingRows.length, 1);
      }

      card.refs.keybindingToggle.click();
      assert.equal(card.refs.keybindingToggle.checked, true);
      disabledKeymapsPackages = lumine.config.get("core.packagesWithKeymapsDisabled") || [];

      assert.equal(_.include(disabledKeymapsPackages, "language-test"), false);

      if (lumine.keymaps.build) {
        keybindingRows = card.element.querySelectorAll(".package-keymap-table tbody tr");
        assert.equal(keybindingRows.length, 1);
      }
    }));

  describe("when a keybinding is copied", () => {
    let [pack, card] = Array.from([]);

    beforeEach(async () => {
      await lumine.packages.activatePackage(
        path.join(__dirname, "../../spec/fixtures", "language-test"),
      );

      pack = lumine.packages.getActivePackage("language-test");
      card = new PackageKeymapView(pack);
    });

    describe("when the keybinding file ends in .cson", () =>
      it("writes a CSON snippet to the clipboard", (t) => {
        t.mock.method(lumine.keymaps, "getUserKeymapPath", () => "keymap.cson");
        card.element.querySelector(".copy-keybinding").click();
        assert.equal(
          lumine.clipboard.read().replace(/\r\n/g, "\n"),
          `\
'test':
  'cmd-g': 'language-test:run'\
`,
        );
      }));

    describe("when the keybinding file ends in .json", () => {
      it("writes a JSON snippet to the clipboard", (t) => {
        t.mock.method(lumine.keymaps, "getUserKeymapPath", () => "keymap.json");
        card.element.querySelector(".copy-keybinding").click();
        assert.equal(
          lumine.clipboard.read().replace(/\r\n/g, "\n"),
          `\
"test": {
  "cmd-g": "language-test:run"
}\
`,
        );
      });
    });
  });

  describe("when the package is active", () =>
    it("displays the correct enablement state", async () => {
      await lumine.packages.activatePackage("status-bar");

      assert.equal(lumine.packages.isPackageActive("status-bar"), true);
      const pack = lumine.packages.getLoadedPackage("status-bar");
      const view = new PackageDetailView(pack, new SettingsView(), new PackageManager());
      packageCard = view.element.querySelector(".package-card");

      // Trigger observeDisabledPackages() here
      // because it is not default in specs
      lumine.packages.observeDisabledPackages();
      lumine.packages.disablePackage("status-bar");
      assert.equal(lumine.packages.isPackageDisabled("status-bar"), true);
      assert.equal(packageCard.classList.contains("disabled"), true);
    }));

  describe("when the package is not active", () => {
    it("displays the correct enablement state", () => {
      lumine.packages.loadPackage("status-bar");
      assert.equal(lumine.packages.isPackageActive("status-bar"), false);
      const pack = lumine.packages.getLoadedPackage("status-bar");
      const view = new PackageDetailView(pack, new SettingsView(), new PackageManager());
      const packageCard = view.element.querySelector(".package-card");

      // Trigger observeDisabledPackages() here
      // because it is not default in specs
      lumine.packages.observeDisabledPackages();
      lumine.packages.disablePackage("status-bar");
      assert.equal(lumine.packages.isPackageDisabled("status-bar"), true);
      assert.equal(packageCard.classList.contains("disabled"), true);
    });

    it("reads the load-scope manifest schema without requiring the package main module", async () => {
      lumine.packages.loadPackage(
        path.join(__dirname, "../../spec/fixtures", "package-with-config"),
      );

      await conditionPromise(() => lumine.packages.isPackageLoaded("package-with-config") === true);

      const pack = lumine.packages.getLoadedPackage("package-with-config");
      assert.equal(lumine.config.get("package-with-config.setting"), "something");
      assert.equal(pack.mainModule, null);
      new PackageDetailView(pack, new SettingsView(), new PackageManager());

      assert.equal(lumine.config.get("package-with-config.setting"), "something");
      assert.equal(pack.mainModule, null);
    });
  });

  describe("when the package was not installed from lumine.io", () => {
    const normalizePackageDataReadmeError = "ERROR: No README data found!";

    it("still displays the Readme", async () => {
      lumine.packages.loadPackage(
        path.join(__dirname, "../../spec/fixtures", "package-with-readme"),
      );

      await conditionPromise(() => {
        return lumine.packages.isPackageLoaded("package-with-readme") === true;
      });

      const pack = lumine.packages.getLoadedPackage("package-with-readme");
      assert.equal(pack.metadata.readme, normalizePackageDataReadmeError);

      const view = new PackageDetailView(pack, new SettingsView(), new PackageManager());
      assert.notEqual(
        view.refs.sections.querySelector(".package-readme").textContent,
        normalizePackageDataReadmeError,
      );
      assert.ok(
        view.refs.sections
          .querySelector(".package-readme")
          .textContent.trim()
          .includes("I am a Readme!"),
      );
    });
  });
});
