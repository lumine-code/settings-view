const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { isDeepStrictEqual } = require("node:util");
const path = require("path");
const fs = require("node:fs");
const os = require("node:os");
const { createRequire } = require("node:module");
const PackageManager = require("../../lib/package-manager");
let scopeContext;
const SnippetsProvider = {
  getSnippets() {
    return {};
  },
};

const wait = timeoutPromise;

describe("SettingsView", function () {
  let main, recentSettings, settingsView, requireActive;
  const packageManager = new PackageManager();

  beforeEach(async (t) => {
    // The opener and these fixtures must use the same package generation.
    const pack = await lumine.packages.activatePackage("settings-view");
    // Most cases exercise Core; the Search cases opt in explicitly below.
    lumine.config.set("settings-view.enableSettingsSearch", false);
    requireActive = createRequire(path.join(pack.path, "package.json"));
    main = pack.mainModule;
    scopeContext = requireActive("./lib/scope-context");
    scopeContext.setTarget("global");
    recentSettings = requireActive("./lib/recent-settings");
    // `openSetting` records into a module singleton, so specs below would
    // otherwise seed the Search panel for every later spec in the run.
    await recentSettings.clear();
    settingsView = main.createSettingsView({ packageManager, snippetsProvider: SnippetsProvider });
    t.mock.method(settingsView, "initializePanels");

    await conditionPromise(() => settingsView.initializePanels.mock.callCount() > 0);
  });

  it("includes a disabled bundled package from baked metadata when its manifest is absent", (t) => {
    const resourcePath = fs.mkdtempSync(path.join(os.tmpdir(), "settings-baked-resource-"));
    const resourceMetadataPath = path.join(resourcePath, "package.json");
    const packageName = "disabled-bundled-fixture";
    const packagePath = path.join(resourcePath, "node_modules", packageName);
    const metadata = { name: packageName, version: "1.0.0", description: "A disabled package." };
    try {
      fs.writeFileSync(
        resourceMetadataPath,
        JSON.stringify({
          lumineMetadata: {
            packages: { [packageName]: { metadata } },
            menu: {},
            keymaps: {},
          },
        }),
      );
      const getResourcePathResult = resourcePath;
      t.mock.method(lumine.application, "getResourcePath", () => getResourcePathResult);
      t.mock.method(lumine.packages, "getLoadedPackages", () => []);
      t.mock.method(lumine.packages, "resolvePackagePath", (name) =>
        name === packageName ? packagePath : null,
      );
      lumine.config.set("core.disabledPackages", [packageName]);
      settingsView.packages = null;

      assert.equal(fs.existsSync(path.join(packagePath, "package.json")), false);
      assert.deepEqual(settingsView.getPackages(), [
        { name: packageName, metadata, path: packagePath },
      ]);
    } finally {
      lumine.application.getResourcePath.and?.callThrough();
      lumine.packages.getLoadedPackages.and?.callThrough();
      lumine.packages.resolvePackagePath.and?.callThrough();
      if (fs.existsSync(resourceMetadataPath)) {
        delete require.cache[require.resolve(resourceMetadataPath)];
        fs.rmSync(resourceMetadataPath, { force: true });
      }
      fs.rmdirSync(resourcePath);
    }
  });

  describe("external install links", () => {
    it("prepares the Install panel without installing the package", async (t) => {
      const openResult = Promise.resolve();
      t.mock.method(lumine.workspace, "open", () => openResult);
      await lumine.uriHandlers.handleURI(
        "lumine://settings-view/install?source=lumine-code%2Fjupyter-view%40v1.0.0",
      );
      assert.ok(
        lumine.workspace.open.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [
            "lumine://config/install?source=lumine-code%2Fjupyter-view%40v1.0.0",
          ]),
        ),
      );
    });

    it("refuses missing, repeated and unsafe repository sources", (t) => {
      t.mock.method(lumine.workspace, "open", () => {});
      t.mock.method(lumine.notifications, "addWarning", () => {});
      for (const source of [
        undefined,
        ["org/a", "org/b"],
        "file:///tmp/package",
        "https://user:pass@github.com/org/repo",
      ]) {
        main.handleURI({ pathname: "/install", query: { source } });
      }
      assert.equal(lumine.workspace.open.mock.callCount(), 0);
      assert.equal(lumine.notifications.addWarning.mock.callCount(), 4);
    });
  });

  describe("destruction", () => {
    beforeEach(async () => {
      await settingsView.destroy();
      lumine.config.set("settings-view.enableSettingsSearch", true);
      lumine.config.set("settings-view.searchSettingsMinimumScore", 0.05);
      settingsView = main.createSettingsView({});
      settingsView.initializePanels();
    });

    afterEach(() => settingsView.destroy());

    it("destroys panels only once while DOM cleanup is pending", async (t) => {
      const searchPanel = settingsView.panelsByName.Search;
      t.mock.method(searchPanel, "destroy");

      const destruction = settingsView.destroy();
      assert.equal(settingsView.destroy(), destruction);
      assert.equal(searchPanel.destroy.mock.callCount(), 1);
      await destruction;
    });

    it("can close the pane after package deactivation has destroyed the search DOM", async (t) => {
      const pane = lumine.workspace.getActivePane().splitRight({ items: [settingsView] });
      const searchPanel = settingsView.panelsByName.Search;
      await recentSettings.add("editor.fontSize");
      searchPanel.renderRecentSettings();
      searchPanel.refs.searchEditor.setText("font");
      searchPanel.matchSettings();
      assert.ok(searchPanel.searchResults.length > 0);
      assert.equal(searchPanel.recentViews.length, 1);
      t.mock.method(searchPanel, "destroy");

      main.deactivate();
      await lumine.views.getNextUpdatePromise();
      assert.equal(searchPanel.refs.searchResults, undefined);
      assert.equal(searchPanel.refs.recentResults, undefined);

      assert.doesNotThrow(() => pane.destroy());
      assert.equal(searchPanel.destroy.mock.callCount(), 1);
      assert.deepEqual(searchPanel.searchResults, []);
      assert.deepEqual(searchPanel.recentViews, []);
    });

    it("skips deferred panel initialization after destruction", async () => {
      const view = main.createSettingsView({});
      const destruction = view.destroy();

      view.initializePanels();
      assert.deepEqual(Object.keys(view.panelsByName), []);
      await destruction;
      assert.doesNotThrow(() => view.initializePanels());
    });
  });

  describe("when a package operation fails", function () {
    it("surfaces one operation summary with the complete literal diagnostic", async (t) => {
      t.mock.method(lumine.notifications, "addError");
      const error = new Error("Installing “broken” failed.");
      error.stderr = "npm ERR! boom";
      settingsView.packageManager.emitPackageEvent("install-failed", { name: "broken" }, error);

      assert.equal(lumine.notifications.addError.mock.callCount(), 1);
      const [message, options] = lumine.notifications.addError.mock.calls.at(-1).arguments;
      assert.equal(message, "Package installation failed");
      assert.equal(options.detail, `${error.message}\n\n${error.stderr}\n\n${error.stack}`);
    });
  });

  describe("service lifecycle", () => {
    it("does not rebind observers when another edge still supplies the same Snippets service", (t) => {
      const observed = t.mock.fn();
      const observation = settingsView.snippetsProvider.observe(observed);
      const fallback = observed.mock.calls.at(-1).arguments[0];
      observed.mock.resetCalls();
      const snippets = {};

      const first = main.consumeSnippets(snippets);
      const second = main.consumeSnippets(snippets);
      first.dispose();
      assert.deepEqual(
        observed.mock.calls.map((call) => call.arguments),
        [[snippets]],
      );

      second.dispose();
      assert.deepEqual(
        observed.mock.calls.map((call) => call.arguments),
        [[snippets], [fallback]],
      );
      observation.dispose();
    });
  });

  describe("when the package is disabled", function () {
    it("offers to enable it again from the warning notification", async function (t) {
      const notification = { dismiss: t.mock.fn() };
      const addWarningResult = notification;
      t.mock.method(lumine.notifications, "addWarning", () => addWarningResult);
      t.mock.method(lumine.packages, "enablePackage", () => {});
      lumine.config.set("editor.fontSize", 37, { local: true });

      main.deactivate();
      assert.equal(lumine.config.get("editor.fontSize"), 37);

      const [message, options] = lumine.notifications.addWarning.mock.calls.at(-1).arguments;
      assert.ok(message.includes("disabled the settings-view package"));
      assert.equal(options.dismissable, true);
      assert.equal(options.buttons.length, 1);
      assert.equal(options.buttons[0].text, "Enable Settings View");

      options.buttons[0].onDidClick();
      assert.ok(
        lumine.packages.enablePackage.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["settings-view"]),
        ),
      );
      assert.ok(notification.dismiss.mock.callCount() > 0);
      if (lumine.packages.getPackageLifecycleState("settings-view") === "active") {
        await lumine.packages.deactivatePackage("settings-view");
      }
    });
  });

  describe("serialization", function () {
    it("keeps the mounted settings URI current when the scope changes", async () => {
      await settingsView.destroy();
      const uri = "lumine://config/editor?first=1&scope=.source.python&last=2";
      settingsView = main.createSettingsView({ uri });
      const pane = lumine.workspace.getActivePane();
      pane.addItem(settingsView);
      const changes = [];
      const subscription = settingsView.onDidChangeURI((event) => {
        assert.equal(settingsView.getURI(), event.newURI);
        changes.push(event);
      });
      try {
        assert.equal(lumine.workspace.getPaneItemForURI(uri), settingsView);
        scopeContext.set(".source.js");
        const scoped = "lumine://config/editor?first=1&last=2&scope=.source.js";
        assert.equal(lumine.workspace.getPaneItemForURI(uri), undefined);
        assert.equal(lumine.workspace.getPaneItemForURI(scoped), settingsView);
        scopeContext.set(".source.js");
        scopeContext.setTarget("window");
        subscription.dispose();
        scopeContext.set(null);
        assert.equal(lumine.workspace.getPaneItemForURI(scoped), undefined);
        assert.equal(
          lumine.workspace.getPaneItemForURI("lumine://config/editor?first=1&last=2"),
          settingsView,
        );
        assert.deepEqual(changes, [{ oldURI: uri, newURI: scoped }]);
      } finally {
        subscription.dispose();
        scopeContext.setTarget("global");
        scopeContext.set(null);
        await pane.destroyItem(settingsView, true);
      }
    });

    it("remembers which panel was visible", async () => {
      settingsView.showPanel("Themes");
      const newSettingsView = main.createSettingsView(settingsView.serialize());
      settingsView.destroy();
      globalThis.attachToDOM(newSettingsView.element);
      newSettingsView.initializePanels();
      assert.deepEqual(newSettingsView.activePanel, { name: "Themes", options: {} });
    });

    it("remembers the selected scope", () => {
      scopeContext.set(".source.python");
      const state = settingsView.serialize();
      const newSettingsView = main.createSettingsView(state);
      assert.equal(scopeContext.get(), ".source.python");
      assert.ok(newSettingsView.getURI().includes("scope=.source.python"));
      newSettingsView.destroy();
    });

    it("keeps the editing target out of serialized state and Settings URIs", () => {
      scopeContext.set(".source.python");
      const originalURI = settingsView.getURI();
      scopeContext.setTarget("window");
      const state = settingsView.serialize();
      assert.equal(state.target, undefined);
      assert.equal(state.local, undefined);
      assert.ok(!state.uri.includes("target="));
      assert.ok(!state.uri.includes("local="));
      assert.equal(state.uri, originalURI);
      assert.equal(new scopeContext.constructor().getTarget(), "global");
      scopeContext.setTarget("global");
    });

    it("shows the previously active panel if it is added after deserialization", async () => {
      settingsView.addCorePanel("Panel 1", "panel-1", function () {
        const div = document.createElement("div");
        div.id = "panel-1";
        return {
          element: div,
          show() {
            return (div.style.display = "");
          },
          focus() {
            return div.focus();
          },
          destroy() {
            return div.remove();
          },
        };
      });
      settingsView.showPanel("Panel 1");
      const newSettingsView = main.createSettingsView(settingsView.serialize());
      newSettingsView.addPanel("Panel 1", function () {
        const div = document.createElement("div");
        div.id = "panel-1";
        return {
          element: div,
          show() {
            return (div.style.display = "");
          },
          focus() {
            return div.focus();
          },
          destroy() {
            return div.remove();
          },
        };
      });
      newSettingsView.initializePanels();
      globalThis.attachToDOM(newSettingsView.element);
      assert.deepEqual(newSettingsView.activePanel, { name: "Panel 1", options: {} });
    });

    it("shows the Settings panel if the last saved active panel name no longer exists", async () => {
      settingsView.addCorePanel("Panel 1", "panel1", function () {
        const div = document.createElement("div");
        div.id = "panel-1";
        return {
          element: div,
          show() {
            return (div.style.display = "");
          },
          focus() {
            return div.focus();
          },
          destroy() {
            return div.remove();
          },
        };
      });
      settingsView.showPanel("Panel 1");
      const newSettingsView = main.createSettingsView(settingsView.serialize());
      settingsView.destroy();
      globalThis.attachToDOM(newSettingsView.element);
      newSettingsView.initializePanels();
      assert.deepEqual(newSettingsView.activePanel, { name: "Core", options: {} });
    });

    it("serializes the active panel name even when the panels were never initialized", async () => {
      settingsView.showPanel("Themes");
      const settingsView2 = main.createSettingsView(settingsView.serialize());
      const settingsView3 = main.createSettingsView(settingsView2.serialize());
      globalThis.attachToDOM(settingsView3.element);
      settingsView3.initializePanels();
      assert.deepEqual(settingsView3.activePanel, { name: "Themes", options: {} });
    });
  });

  describe("the default panel", function () {
    it("connects a new panel hidden before showing it", (t) => {
      const element = document.createElement("div");
      const panel = {
        element,
        show: t.mock.fn(() => {
          assert.equal(element.style.display, "none");
          element.style.display = "";
        }),
        focus: t.mock.fn(),
      };

      settingsView.appendPanel(panel);

      assert.ok(panel.show.mock.callCount() > 0);
      assert.ok(panel.focus.mock.callCount() > 0);
      assert.equal(element.style.display, "");
    });

    it("defaults to the Search panel when settings search is enabled", async () => {
      lumine.config.set("settings-view.enableSettingsSearch", true);
      const view = main.createSettingsView({ packageManager, snippetsProvider: SnippetsProvider });
      globalThis.attachToDOM(view.element);
      view.initializePanels();
      assert.deepEqual(view.activePanel, { name: "Search", options: {} });
      view.destroy();
    });

    it("falls back to the Core panel when settings search is disabled", async () => {
      lumine.config.set("settings-view.enableSettingsSearch", false);
      const view = main.createSettingsView({ packageManager, snippetsProvider: SnippetsProvider });
      globalThis.attachToDOM(view.element);
      view.initializePanels();
      assert.deepEqual(view.activePanel, { name: "Core", options: {} });
      view.destroy();
    });

    it("focuses the search editor rather than the panel that contains it", async () => {
      lumine.config.set("settings-view.enableSettingsSearch", true);
      const view = main.createSettingsView({ packageManager, snippetsProvider: SnippetsProvider });
      globalThis.attachToDOM(view.element);
      view.initializePanels();
      const searchEditor = view.panelsByName["Search"].refs.searchEditor.element;
      assert.equal(searchEditor.contains(document.activeElement), true);

      // And the view's own focus handler leaves it there instead of taking it
      // back to the panel element.
      view.focusActivePanel();
      assert.equal(searchEditor.contains(document.activeElement), true);
      view.destroy();
    });
  });

  describe(".addCorePanel(name, iconName, view)", () =>
    it("adds a menu entry to the left and a panel that can be activated by clicking it", async () => {
      settingsView.addCorePanel("Panel 1", "panel1", function () {
        const div = document.createElement("div");
        div.id = "panel-1";
        return {
          element: div,
          show() {
            return (div.style.display = "");
          },
          focus() {
            return div.focus();
          },
          destroy() {
            return div.remove();
          },
        };
      });
      settingsView.addCorePanel("Panel 2", "panel2", function () {
        const div = document.createElement("div");
        div.id = "panel-2";
        return {
          element: div,
          show() {
            return (div.style.display = "");
          },
          focus() {
            return div.focus();
          },
          destroy() {
            return div.remove();
          },
        };
      });

      assert.ok(
        settingsView.refs.panelMenu.querySelector('li[name="Panel 1"]') instanceof HTMLElement,
      );
      assert.ok(
        settingsView.refs.panelMenu.querySelector('li[name="Panel 2"]') instanceof HTMLElement,
      );

      globalThis.attachToDOM(settingsView.element);
      settingsView.refs.panelMenu.querySelector('li[name="Panel 1"] a').click();
      assert.equal(settingsView.refs.panelMenu.querySelectorAll(".active").length, 1);
      assert.ok(
        settingsView.refs.panelMenu
          .querySelector('li[name="Panel 1"]')
          .classList.contains("active"),
      );
      assert.equal(isDisplayed(settingsView.refs.panels.querySelector("#panel-1")), true);
      assert.ok(!(settingsView.refs.panels.querySelector("#panel-2") instanceof HTMLElement));
      settingsView.refs.panelMenu.querySelector('li[name="Panel 2"] a').click();
      assert.equal(settingsView.refs.panelMenu.querySelectorAll(".active").length, 1);
      assert.ok(
        settingsView.refs.panelMenu
          .querySelector('li[name="Panel 2"]')
          .classList.contains("active"),
      );
      assert.equal(isDisplayed(settingsView.refs.panels.querySelector("#panel-1")), false);
      assert.equal(isDisplayed(settingsView.refs.panels.querySelector("#panel-2")), true);
    }));

  describe("when the package is activated", function () {
    const openWithCommand = async (command) => {
      const opened = new Promise((resolve) => {
        const subscription = lumine.workspace.onDidOpen(() => {
          subscription.dispose();
          resolve();
        });
      });
      lumine.commands.dispatch(lumine.views.getView(lumine.workspace), command);
      await opened;
    };

    beforeEach(async () => {
      globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
      await lumine.packages.activatePackage("settings-view");
    });

    describe("when the settings view is opened with a settings-view:* command", function () {
      beforeEach(() => (settingsView = null));

      describe("settings-view:open", function () {
        it("owns the automatic Settings keybinding", function () {
          const keybindings = lumine.keymaps.findKeyBindings({
            command: "settings-view:open",
            target: lumine.views.getView(lumine.workspace),
          });

          const expectedKeystrokes = process.platform === "darwin" ? "cmd-," : "ctrl-,";
          assert.ok(keybindings.map(({ keystrokes }) => keystrokes).includes(expectedKeystrokes));
        });

        it("opens the settings view", async () => {
          await openWithCommand("settings-view:open");
          assert.deepEqual(lumine.workspace.getActivePaneItem().activePanel, {
            name: "Core",
            options: {},
          });
        });

        it("always open existing item in workspace", async () => {
          const center = lumine.workspace.getCenter();
          let pane1, pane2;

          await lumine.workspace.open(null, { split: "right" });
          assert.equal(center.getPanes().length, 2);
          [pane1, pane2] = center.getPanes();
          assert.equal(lumine.workspace.getActivePane(), pane2);

          await openWithCommand("settings-view:open");

          assert.deepEqual(lumine.workspace.getActivePaneItem().activePanel, {
            name: "Core",
            options: {},
          });
          assert.equal(lumine.workspace.getActivePane(), pane2);

          pane1.activate();

          await openWithCommand("settings-view:open");

          assert.deepEqual(lumine.workspace.getActivePaneItem().activePanel, {
            name: "Core",
            options: {},
          });
          assert.equal(lumine.workspace.getActivePane(), pane2);
        });
      });

      describe("settings-view:core", () =>
        it("opens the core settings view", async () => {
          await openWithCommand("settings-view:editor");
          await openWithCommand("settings-view:core");
          assert.deepEqual(lumine.workspace.getActivePaneItem().activePanel, {
            name: "Core",
            options: { uri: "lumine://config/core" },
          });
        }));

      describe("settings-view:editor", () =>
        it("opens the editor settings view", async () => {
          await openWithCommand("settings-view:editor");
          assert.deepEqual(lumine.workspace.getActivePaneItem().activePanel, {
            name: "Editor",
            options: { uri: "lumine://config/editor" },
          });
        }));

      describe("settings-view:show-keybindings", () =>
        it("opens the settings view to the keybindings page", async () => {
          await openWithCommand("settings-view:show-keybindings");
          assert.deepEqual(lumine.workspace.getActivePaneItem().activePanel, {
            name: "Keybindings",
            options: { uri: "lumine://config/keybindings" },
          });
        }));

      describe("the theme mode commands", () =>
        it("set theme.mode without opening a settings view", async () => {
          const workspaceElement = lumine.views.getView(lumine.workspace);

          lumine.commands.dispatch(workspaceElement, "settings-view:use-dark-mode");
          assert.equal(lumine.config.get("theme.mode"), "dark");

          lumine.commands.dispatch(workspaceElement, "settings-view:use-light-mode");
          assert.equal(lumine.config.get("theme.mode"), "light");

          lumine.commands.dispatch(workspaceElement, "settings-view:use-system-mode");
          assert.equal(lumine.config.get("theme.mode"), "system");
        }));

      describe("settings-view:uninstall-themes", () =>
        it("opens the settings view to the themes page", async () => {
          await openWithCommand("settings-view:uninstall-themes");
          assert.deepEqual(lumine.workspace.getActivePaneItem().activePanel, {
            name: "Themes",
            options: { uri: "lumine://config/themes" },
          });
        }));

      describe("settings-view:uninstall-packages", () =>
        it("opens the settings view to the install page", async () => {
          await openWithCommand("settings-view:uninstall-packages");
          assert.deepEqual(lumine.workspace.getActivePaneItem().activePanel, {
            name: "Packages",
            options: { uri: "lumine://config/packages" },
          });
        }));

      describe("settings-view:install-packages-and-themes", () =>
        it("opens the settings view to the install page", async () => {
          await openWithCommand("settings-view:install-packages-and-themes");
          assert.deepEqual(lumine.workspace.getActivePaneItem().activePanel, {
            name: "Install",
            options: { uri: "lumine://config/install" },
          });
        }));
    });

    describe("when lumine.workspace.open() is used with a config URI", function () {
      const focusIsWithinActivePanel = function () {
        const activePanel = settingsView.panelsByName[settingsView.activePanel.name];
        return (
          activePanel.element === document.activeElement ||
          activePanel.element.contains(document.activeElement)
        );
      };

      const expectActivePanelToBeKeyboardScrollable = function (t) {
        const activePanel = settingsView.panelsByName[settingsView.activePanel.name];
        const scroll = t.mock.method(activePanel.element, "scrollTo");
        lumine.commands.dispatch(activePanel.element, "core:page-down");
        assert.equal(scroll.mock.callCount(), 1);
        lumine.commands.dispatch(activePanel.element, "core:page-up");
        assert.equal(scroll.mock.callCount(), 2);
      };

      beforeEach(() => (settingsView = null));

      it("opens the settings to the correct panel with lumine://config/<panel-name> and that panel is keyboard-scrollable", async (t) => {
        settingsView = await lumine.workspace.open("lumine://config");

        await new Promise((done) => process.nextTick(done));
        assert.deepEqual(settingsView.activePanel, { name: "Core", options: {} });
        assert.equal(focusIsWithinActivePanel(), true);
        expectActivePanelToBeKeyboardScrollable(t);

        settingsView = await lumine.workspace.open("lumine://config/editor");

        await timeoutPromise(1);
        assert.deepEqual(settingsView.activePanel, {
          name: "Editor",
          options: { uri: "lumine://config/editor" },
        });
        assert.equal(focusIsWithinActivePanel(), true);
        expectActivePanelToBeKeyboardScrollable(t);

        settingsView = await lumine.workspace.open("lumine://config/keybindings");

        await timeoutPromise(1);
        assert.deepEqual(settingsView.activePanel, {
          name: "Keybindings",
          options: { uri: "lumine://config/keybindings" },
        });
        assert.equal(focusIsWithinActivePanel(), true);
        expectActivePanelToBeKeyboardScrollable(t);

        settingsView = await lumine.workspace.open("lumine://config/packages");

        await timeoutPromise(1);
        assert.deepEqual(settingsView.activePanel, {
          name: "Packages",
          options: { uri: "lumine://config/packages" },
        });
        assert.equal(focusIsWithinActivePanel(), true);
        expectActivePanelToBeKeyboardScrollable(t);

        settingsView = await lumine.workspace.open("lumine://config/themes");

        await timeoutPromise(1);
        assert.deepEqual(settingsView.activePanel, {
          name: "Themes",
          options: { uri: "lumine://config/themes" },
        });
        assert.equal(focusIsWithinActivePanel(), true);
        expectActivePanelToBeKeyboardScrollable(t);

        settingsView = await lumine.workspace.open("lumine://config/updates");

        await timeoutPromise(1);
        // The legacy updates URI redirects to the Update panel.
        assert.deepEqual(settingsView.activePanel, {
          name: "Update",
          options: { uri: "lumine://config/updates" },
        });
        assert.equal(focusIsWithinActivePanel(), true);
        expectActivePanelToBeKeyboardScrollable(t);

        settingsView = await lumine.workspace.open("lumine://config/install");

        let hasSystemPanel;
        await timeoutPromise(1);
        assert.deepEqual(settingsView.activePanel, {
          name: "Install",
          options: { uri: "lumine://config/install" },
        });
        assert.equal(focusIsWithinActivePanel(), true);
        expectActivePanelToBeKeyboardScrollable(t);
        hasSystemPanel = settingsView.panelsByName["System"] != null;

        if (hasSystemPanel) {
          settingsView = await lumine.workspace.open("lumine://config/system");

          await timeoutPromise(1);
          assert.deepEqual(settingsView.activePanel, {
            name: "System",
            options: { uri: "lumine://config/system" },
          });
          assert.equal(focusIsWithinActivePanel(), true);
          expectActivePanelToBeKeyboardScrollable(t);
        }
      });

      it("opens the package settings view with lumine://config/packages/<package-name>", async () => {
        await lumine.packages.activatePackage(
          path.join(__dirname, "../../spec/fixtures", "package-with-readme"),
        );

        settingsView = await lumine.workspace.open("lumine://config/packages/package-with-readme");

        await new Promise((done) => process.nextTick(done));
        assert.deepEqual(settingsView.activePanel, {
          name: "package-with-readme",
          options: {
            uri: "lumine://config/packages/package-with-readme",
            pack: {
              name: "package-with-readme",
              metadata: {
                name: "package-with-readme",
              },
            },
            back: "Packages",
          },
        });
      });

      it("keeps the open package detail panel and refreshes it when the package is re-activated", async () => {
        await lumine.packages.activate();
        await lumine.packages.activatePackage(
          path.join(__dirname, "../../spec/fixtures", "package-with-readme"),
        );
        let settingsView = await lumine.workspace.open(
          "lumine://config/packages/package-with-readme",
        );

        await wait(10);

        const detailInitial = settingsView.getOrCreatePanel("package-with-readme");
        assert.ok(detailInitial);

        await lumine.packages.deactivatePackage("package-with-readme");
        await lumine.packages.activatePackage(
          path.join(__dirname, "../../spec/fixtures", "package-with-readme"),
        );
        await lumine.workspace.open("lumine://config/packages/package-with-readme");

        // The panel the reader has open is the one that must reflect the change,
        // so it stays and updates itself rather than being dropped and rebuilt
        // on the next visit — which left this one stale and orphaned in the DOM.
        assert.equal(settingsView.getOrCreatePanel("package-with-readme"), detailInitial);
        assert.equal(settingsView.refs.panels.contains(detailInitial.element), true);
      });

      it("recreates an origin-keyed detail panel when a selected ref changes the package name", async () => {
        settingsView = main.createSettingsView({
          packageManager,
          snippetsProvider: SnippetsProvider,
        });
        const originKey = "github.com/owner/renamed-package";
        const detailInitial = settingsView.getOrCreatePanel(`origin:${originKey}`, {
          pack: {
            name: "old-package-name",
            repository: "owner/renamed-package",
            originKey,
            resolvedSha: "a".repeat(40),
            selectedRef: { type: "tag", value: "v1.0.0" },
            status: "ready",
            engines: { lumine: "*" },
          },
        });
        const detailAfterRename = settingsView.getOrCreatePanel(`origin:${originKey}`, {
          pack: {
            name: "new-package-name",
            repository: "owner/renamed-package",
            originKey,
            resolvedSha: "b".repeat(40),
            selectedRef: { type: "tag", value: "v2.0.0" },
            status: "ready",
            engines: { lumine: "*" },
          },
        });

        assert.notEqual(detailAfterRename, detailInitial);
        assert.equal(detailAfterRename.pack.name, "new-package-name");
        assert.equal(settingsView.panelsByName[`origin:${originKey}`], detailAfterRename);
      });

      it("passes the URI to a pane's beforeShow() method on settings view initialization", async (t) => {
        const InstallPanel = requireActive("./lib/install-panel");
        t.mock.method(InstallPanel.prototype, "beforeShow", () => {});

        settingsView = await lumine.workspace.open("lumine://config/install/package:something");

        await conditionPromise(
          () => settingsView.activePanel != null,
          "The activePanel should be set",
          5000,
        );

        assert.deepEqual(settingsView.activePanel, {
          name: "Install",
          options: { uri: "lumine://config/install/package:something" },
        });
        assert.ok(
          ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
            InstallPanel.prototype.beforeShow.mock.calls,
            [
              {
                uri: "lumine://config/install/package:something",
              },
            ],
          ),
        );
      });

      it("passes the URI to a pane's beforeShow() method after initialization", async (t) => {
        const InstallPanel = requireActive("./lib/install-panel");
        t.mock.method(InstallPanel.prototype, "beforeShow", () => {});

        settingsView = await lumine.workspace.open("lumine://config");

        await new Promise((done) => process.nextTick(done));

        assert.deepEqual(settingsView.activePanel, { name: "Core", options: {} });

        settingsView = await lumine.workspace.open("lumine://config/install/package:something");

        await timeoutPromise(1);
        assert.deepEqual(settingsView.activePanel, {
          name: "Install",
          options: { uri: "lumine://config/install/package:something" },
        });
        assert.ok(
          ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
            InstallPanel.prototype.beforeShow.mock.calls,
            [
              {
                uri: "lumine://config/install/package:something",
              },
            ],
          ),
        );
      });
    });

    describe("when the package is then deactivated", function () {
      beforeEach(() => (settingsView = null));

      it("calls the dispose method on all panels", async (t) => {
        await openWithCommand("settings-view:open");

        settingsView = lumine.workspace.getActivePaneItem();
        const panels = [
          settingsView.getOrCreatePanel("Core"),
          settingsView.getOrCreatePanel("Editor"),
          settingsView.getOrCreatePanel("Keybindings"),
          settingsView.getOrCreatePanel("Packages"),
          settingsView.getOrCreatePanel("Themes"),
          settingsView.getOrCreatePanel("Install"),
        ];
        const systemPanel = settingsView.getOrCreatePanel("System");
        if (systemPanel != null) {
          panels.push(systemPanel);
        }

        // A panel either disposes or destroys; spy on whichever it has.
        const teardown = panels.map((panel) => (panel.dispose ? "dispose" : "destroy"));
        panels.forEach((panel, index) => t.mock.method(panel, teardown[index], () => {}));

        await lumine.packages.deactivatePackage("settings-view");

        panels.forEach((panel, index) => {
          assert.ok(panel[teardown[index]].mock.callCount() > 0);
        });
      });
    });
  });

  describe("opening a search result", () => {
    it("routes settings that live outside the Core panel", async (t) => {
      t.mock.method(settingsView, "showPanel", () => {});
      t.mock.method(settingsView, "revealSetting", () => {});

      settingsView.openSetting("core.themes");
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          settingsView.showPanel.mock.calls,
          [
            "Themes",
            {
              uri: "lumine://config/themes",
            },
          ],
        ),
      );

      settingsView.openSetting("core.uriHandlerRegistration");
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          settingsView.showPanel.mock.calls,
          [
            "URI Handling",
            {
              uri: "lumine://config/uri-handling",
            },
          ],
        ),
      );

      settingsView.openSetting("editor.tabLength");
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          settingsView.showPanel.mock.calls,
          [
            "Editor",
            {
              uri: "lumine://config/editor",
            },
          ],
        ),
      );
    });

    it("persists recently opened settings across package generations", async (t) => {
      t.mock.method(settingsView, "showPanel", () => {});
      t.mock.method(settingsView, "revealSetting", () => {});
      await settingsView.openSetting("editor.fontSize");
      await lumine.packages.deactivatePackage("settings-view");
      const pack = await lumine.packages.activatePackage("settings-view");
      const requireCurrent = createRequire(path.join(pack.path, "package.json"));
      assert.deepEqual(requireCurrent("./lib/recent-settings").getPaths(), ["editor.fontSize"]);
    });

    it("records the setting as recently opened, most recent first", async (t) => {
      t.mock.method(settingsView, "showPanel", () => {});
      t.mock.method(settingsView, "revealSetting", () => {});

      await settingsView.openSetting("editor.fontSize");
      await settingsView.openSetting("core.closeDeletedFileTabs");
      await settingsView.openSetting("editor.fontSize");

      assert.deepEqual(recentSettings.getPaths(), ["editor.fontSize", "core.closeDeletedFileTabs"]);
    });

    it("expands, scrolls to, focuses, and highlights a nested setting", async (t) => {
      const panelElement = document.createElement("div");
      const section = document.createElement("section");
      section.classList.add("sub-section", "collapsed");
      const target = document.createElement("div");
      target.dataset.settingKey = "example.group.enabled";
      target.scrollIntoView = t.mock.fn();
      const input = document.createElement("input");
      target.appendChild(input);
      section.appendChild(target);
      panelElement.appendChild(section);
      globalThis.attachToDOM(panelElement);

      settingsView.panelsByName.Example = {
        element: panelElement,
        destroy: () => panelElement.remove(),
      };
      settingsView.activePanel = { name: "Example", options: {} };

      assert.equal(settingsView.revealSetting("example.group.enabled"), true);
      assert.ok(!section.classList.contains("collapsed"));
      assert.ok(target.classList.contains("search-settings-match"));
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          target.scrollIntoView.mock.calls,
          [{ block: "center" }],
        ),
      );
      assert.equal(document.activeElement, input);
    });
  });

  describe("when the active theme has settings", function () {
    let panel = null;

    beforeEach(async (t) => {
      lumine.packages.packageDirPaths.push(path.join(__dirname, "../../spec/fixtures"));
      lumine.packages.loadPackage("ui-theme-with-config");
      lumine.packages.loadPackage("syntax-theme-with-config");
      lumine.config.set("theme.mode", "dark");
      lumine.config.set("theme.dark", ["ui-theme-with-config", "syntax-theme-with-config"]);

      const reloadedHandler = t.mock.fn();
      lumine.themes.onDidChangeActiveThemes(reloadedHandler);
      lumine.themes.activatePackages();

      await conditionPromise(() => {
        return reloadedHandler.mock.callCount() === 1;
      }, "themes to be reloaded");

      settingsView.showPanel("Themes");
      panel = settingsView.element.querySelector(".themes-panel");
    });

    afterEach(() => lumine.themes.unwatchUserStylesheet());

    describe("when the UI theme's settings button is clicked", () => {
      it("navigates to that theme's detail view", async () => {
        globalThis.attachToDOM(settingsView.element);
        assert.equal(isDisplayed(panel.querySelector(".dark-ui-theme-settings")), true);

        panel.querySelector(".dark-ui-theme-settings").click();
        const packageDetail = settingsView.element.querySelector(".package-detail li.active");
        assert.equal(packageDetail.textContent, "UI Theme With Config");
      });
    });

    describe("when the syntax theme's settings button is clicked", () => {
      it("navigates to that theme's detail view", async () => {
        globalThis.attachToDOM(settingsView.element);
        assert.equal(isDisplayed(panel.querySelector(".dark-syntax-theme-settings")), true);

        panel.querySelector(".dark-syntax-theme-settings").click();
        const packageDetail = settingsView.element.querySelector(".package-detail li.active");
        assert.equal(packageDetail.textContent, "Syntax Theme With Config");
      });
    });
  });
});

function isDisplayed(element) {
  return !!element && (element.offsetWidth !== 0 || element.offsetHeight !== 0);
}
