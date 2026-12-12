const path = require("path");
const fs = require("node:fs");
const os = require("node:os");
const { createRequire } = require("node:module");
const PackageManager = require("../lib/package-manager");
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

  beforeEach(async () => {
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
    spyOn(settingsView, "initializePanels").and.callThrough();
    window.advanceClock(10000);
    await conditionPromise(() => settingsView.initializePanels.calls.count() > 0);
  });

  it("includes a disabled bundled package from baked metadata when its manifest is absent", () => {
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
      spyOn(lumine.application, "getResourcePath").and.returnValue(resourcePath);
      spyOn(lumine.packages, "getLoadedPackages").and.callFake(() => []);
      spyOn(lumine.packages, "resolvePackagePath").and.callFake((name) =>
        name === packageName ? packagePath : null,
      );
      lumine.config.set("core.disabledPackages", [packageName]);
      settingsView.packages = null;

      expect(fs.existsSync(path.join(packagePath, "package.json"))).toBe(false);
      expect(settingsView.getPackages()).toEqual([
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
    it("prepares the Install panel without installing the package", async () => {
      spyOn(lumine.workspace, "open").and.returnValue(Promise.resolve());
      await lumine.uriHandlers.handleURI(
        "lumine://settings-view/install?source=lumine-code%2Fjupyter-view%40v1.0.0",
      );
      expect(lumine.workspace.open).toHaveBeenCalledWith(
        "lumine://config/install?source=lumine-code%2Fjupyter-view%40v1.0.0",
      );
    });

    it("refuses missing, repeated and unsafe repository sources", () => {
      spyOn(lumine.workspace, "open");
      spyOn(lumine.notifications, "addWarning");
      for (const source of [
        undefined,
        ["org/a", "org/b"],
        "file:///tmp/package",
        "https://user:pass@github.com/org/repo",
      ]) {
        main.handleURI({ pathname: "/install", query: { source } });
      }
      expect(lumine.workspace.open).not.toHaveBeenCalled();
      expect(lumine.notifications.addWarning.calls.count()).toBe(4);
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

    it("destroys panels only once while DOM cleanup is pending", async () => {
      const searchPanel = settingsView.panelsByName.Search;
      spyOn(searchPanel, "destroy").and.callThrough();

      const destruction = settingsView.destroy();
      expect(settingsView.destroy()).toBe(destruction);
      expect(searchPanel.destroy.calls.count()).toBe(1);
      await destruction;
    });

    it("can close the pane after package deactivation has destroyed the search DOM", async () => {
      const pane = lumine.workspace.getActivePane().splitRight({ items: [settingsView] });
      const searchPanel = settingsView.panelsByName.Search;
      await recentSettings.add("editor.fontSize");
      searchPanel.renderRecentSettings();
      searchPanel.refs.searchEditor.setText("font");
      searchPanel.matchSettings();
      expect(searchPanel.searchResults.length).toBeGreaterThan(0);
      expect(searchPanel.recentViews.length).toBe(1);
      spyOn(searchPanel, "destroy").and.callThrough();

      main.deactivate();
      await lumine.views.getNextUpdatePromise();
      expect(searchPanel.refs.searchResults).toBeUndefined();
      expect(searchPanel.refs.recentResults).toBeUndefined();

      expect(() => pane.destroy()).not.toThrow();
      expect(searchPanel.destroy.calls.count()).toBe(1);
      expect(searchPanel.searchResults).toEqual([]);
      expect(searchPanel.recentViews).toEqual([]);
    });

    it("skips deferred panel initialization after destruction", async () => {
      const view = main.createSettingsView({});
      const destruction = view.destroy();

      view.initializePanels();
      expect(Object.keys(view.panelsByName)).toEqual([]);
      await destruction;
      expect(() => view.initializePanels()).not.toThrow();
    });
  });

  describe("when a package operation fails", function () {
    it("surfaces one operation summary with the complete literal diagnostic", async () => {
      spyOn(lumine.notifications, "addError").and.callThrough();
      const error = new Error("Installing “broken” failed.");
      error.stderr = "npm ERR! boom";
      settingsView.packageManager.emitPackageEvent("install-failed", { name: "broken" }, error);

      expect(lumine.notifications.addError.calls.count()).toBe(1);
      const [message, options] = lumine.notifications.addError.calls.mostRecent().args;
      expect(message).toBe("Package installation failed");
      expect(options.detail).toBe(`${error.message}\n\n${error.stderr}\n\n${error.stack}`);
    });
  });

  describe("service lifecycle", () => {
    it("does not rebind observers when another edge still supplies the same Snippets service", () => {
      const observed = jasmine.createSpy("observe Snippets service");
      const observation = settingsView.snippetsProvider.observe(observed);
      const fallback = observed.calls.mostRecent().args[0];
      observed.calls.reset();
      const snippets = {};

      const first = main.consumeSnippets(snippets);
      const second = main.consumeSnippets(snippets);
      first.dispose();
      expect(observed.calls.allArgs()).toEqual([[snippets]]);

      second.dispose();
      expect(observed.calls.allArgs()).toEqual([[snippets], [fallback]]);
      observation.dispose();
    });
  });

  describe("when the package is disabled", function () {
    it("offers to enable it again from the warning notification", async function () {
      const notification = { dismiss: jasmine.createSpy("dismiss") };
      spyOn(lumine.notifications, "addWarning").and.returnValue(notification);
      spyOn(lumine.packages, "enablePackage");
      lumine.config.set("editor.fontSize", 37, { local: true });

      main.deactivate();
      expect(lumine.config.get("editor.fontSize")).toBe(37);

      const [message, options] = lumine.notifications.addWarning.calls.mostRecent().args;
      expect(message).toContain("disabled the settings-view package");
      expect(options.dismissable).toBe(true);
      expect(options.buttons).toHaveLength(1);
      expect(options.buttons[0].text).toBe("Enable Settings View");

      options.buttons[0].onDidClick();
      expect(lumine.packages.enablePackage).toHaveBeenCalledWith("settings-view");
      expect(notification.dismiss).toHaveBeenCalled();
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
        expect(settingsView.getURI()).toBe(event.newURI);
        changes.push(event);
      });
      try {
        expect(lumine.workspace.getPaneItemForURI(uri)).toBe(settingsView);
        scopeContext.set(".source.js");
        const scoped = "lumine://config/editor?first=1&last=2&scope=.source.js";
        expect(lumine.workspace.getPaneItemForURI(uri)).toBeUndefined();
        expect(lumine.workspace.getPaneItemForURI(scoped)).toBe(settingsView);
        scopeContext.set(".source.js");
        scopeContext.setTarget("window");
        subscription.dispose();
        scopeContext.set(null);
        expect(lumine.workspace.getPaneItemForURI(scoped)).toBeUndefined();
        expect(lumine.workspace.getPaneItemForURI("lumine://config/editor?first=1&last=2")).toBe(
          settingsView,
        );
        expect(changes).toEqual([{ oldURI: uri, newURI: scoped }]);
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
      jasmine.attachToDOM(newSettingsView.element);
      newSettingsView.initializePanels();
      expect(newSettingsView.activePanel).toEqual({ name: "Themes", options: {} });
    });

    it("remembers the selected scope", () => {
      scopeContext.set(".source.python");
      const state = settingsView.serialize();
      const newSettingsView = main.createSettingsView(state);
      expect(scopeContext.get()).toBe(".source.python");
      expect(newSettingsView.getURI()).toContain("scope=.source.python");
      newSettingsView.destroy();
    });

    it("keeps the editing target out of serialized state and Settings URIs", () => {
      scopeContext.set(".source.python");
      const originalURI = settingsView.getURI();
      scopeContext.setTarget("window");
      const state = settingsView.serialize();
      expect(state.target).toBeUndefined();
      expect(state.local).toBeUndefined();
      expect(state.uri).not.toContain("target=");
      expect(state.uri).not.toContain("local=");
      expect(state.uri).toBe(originalURI);
      expect(new scopeContext.constructor().getTarget()).toBe("global");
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
      jasmine.attachToDOM(newSettingsView.element);
      expect(newSettingsView.activePanel).toEqual({ name: "Panel 1", options: {} });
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
      jasmine.attachToDOM(newSettingsView.element);
      newSettingsView.initializePanels();
      expect(newSettingsView.activePanel).toEqual({ name: "Core", options: {} });
    });

    it("serializes the active panel name even when the panels were never initialized", async () => {
      settingsView.showPanel("Themes");
      const settingsView2 = main.createSettingsView(settingsView.serialize());
      const settingsView3 = main.createSettingsView(settingsView2.serialize());
      jasmine.attachToDOM(settingsView3.element);
      settingsView3.initializePanels();
      expect(settingsView3.activePanel).toEqual({ name: "Themes", options: {} });
    });
  });

  describe("the default panel", function () {
    it("connects a new panel hidden before showing it", () => {
      const element = document.createElement("div");
      const panel = {
        element,
        show: jasmine.createSpy("show").and.callFake(() => {
          expect(element.style.display).toBe("none");
          element.style.display = "";
        }),
        focus: jasmine.createSpy("focus"),
      };

      settingsView.appendPanel(panel);

      expect(panel.show).toHaveBeenCalled();
      expect(panel.focus).toHaveBeenCalled();
      expect(element.style.display).toBe("");
    });

    it("defaults to the Search panel when settings search is enabled", async () => {
      lumine.config.set("settings-view.enableSettingsSearch", true);
      const view = main.createSettingsView({ packageManager, snippetsProvider: SnippetsProvider });
      jasmine.attachToDOM(view.element);
      view.initializePanels();
      expect(view.activePanel).toEqual({ name: "Search", options: {} });
      view.destroy();
    });

    it("falls back to the Core panel when settings search is disabled", async () => {
      lumine.config.set("settings-view.enableSettingsSearch", false);
      const view = main.createSettingsView({ packageManager, snippetsProvider: SnippetsProvider });
      jasmine.attachToDOM(view.element);
      view.initializePanels();
      expect(view.activePanel).toEqual({ name: "Core", options: {} });
      view.destroy();
    });

    it("focuses the search editor rather than the panel that contains it", async () => {
      lumine.config.set("settings-view.enableSettingsSearch", true);
      const view = main.createSettingsView({ packageManager, snippetsProvider: SnippetsProvider });
      jasmine.attachToDOM(view.element);
      view.initializePanels();
      const searchEditor = view.panelsByName["Search"].refs.searchEditor.element;
      expect(searchEditor.contains(document.activeElement)).toBe(true);

      // And the view's own focus handler leaves it there instead of taking it
      // back to the panel element.
      view.focusActivePanel();
      expect(searchEditor.contains(document.activeElement)).toBe(true);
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

      expect(settingsView.refs.panelMenu.querySelector('li[name="Panel 1"]')).toExist();
      expect(settingsView.refs.panelMenu.querySelector('li[name="Panel 2"]')).toExist();
      //expect(settingsView.refs.panelMenu.children[1]).toHaveClass 'active' # TODO FIX

      jasmine.attachToDOM(settingsView.element);
      settingsView.refs.panelMenu.querySelector('li[name="Panel 1"] a').click();
      expect(settingsView.refs.panelMenu.querySelectorAll(".active").length).toBe(1);
      expect(settingsView.refs.panelMenu.querySelector('li[name="Panel 1"]')).toHaveClass("active");
      expect(settingsView.refs.panels.querySelector("#panel-1")).toBeVisible();
      expect(settingsView.refs.panels.querySelector("#panel-2")).not.toExist();
      settingsView.refs.panelMenu.querySelector('li[name="Panel 2"] a').click();
      expect(settingsView.refs.panelMenu.querySelectorAll(".active").length).toBe(1);
      expect(settingsView.refs.panelMenu.querySelector('li[name="Panel 2"]')).toHaveClass("active");
      expect(settingsView.refs.panels.querySelector("#panel-1")).toBeHidden();
      expect(settingsView.refs.panels.querySelector("#panel-2")).toBeVisible();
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
      jasmine.attachToDOM(lumine.views.getView(lumine.workspace));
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
          expect(keybindings.map(({ keystrokes }) => keystrokes)).toContain(expectedKeystrokes);
        });

        it("opens the settings view", async () => {
          await openWithCommand("settings-view:open");
          expect(lumine.workspace.getActivePaneItem().activePanel).toEqual({
            name: "Core",
            options: {},
          });
        });

        it("always open existing item in workspace", async () => {
          const center = lumine.workspace.getCenter();
          let pane1, pane2;

          await lumine.workspace.open(null, { split: "right" });
          expect(center.getPanes()).toHaveLength(2);
          [pane1, pane2] = center.getPanes();
          expect(lumine.workspace.getActivePane()).toBe(pane2);

          await openWithCommand("settings-view:open");

          expect(lumine.workspace.getActivePaneItem().activePanel).toEqual({
            name: "Core",
            options: {},
          });
          expect(lumine.workspace.getActivePane()).toBe(pane2);

          pane1.activate();

          await openWithCommand("settings-view:open");

          expect(lumine.workspace.getActivePaneItem().activePanel).toEqual({
            name: "Core",
            options: {},
          });
          expect(lumine.workspace.getActivePane()).toBe(pane2);
        });
      });

      describe("settings-view:core", () =>
        it("opens the core settings view", async () => {
          await openWithCommand("settings-view:editor");
          await openWithCommand("settings-view:core");
          expect(lumine.workspace.getActivePaneItem().activePanel).toEqual({
            name: "Core",
            options: { uri: "lumine://config/core" },
          });
        }));

      describe("settings-view:editor", () =>
        it("opens the editor settings view", async () => {
          await openWithCommand("settings-view:editor");
          expect(lumine.workspace.getActivePaneItem().activePanel).toEqual({
            name: "Editor",
            options: { uri: "lumine://config/editor" },
          });
        }));

      describe("settings-view:show-keybindings", () =>
        it("opens the settings view to the keybindings page", async () => {
          await openWithCommand("settings-view:show-keybindings");
          expect(lumine.workspace.getActivePaneItem().activePanel).toEqual({
            name: "Keybindings",
            options: { uri: "lumine://config/keybindings" },
          });
        }));

      describe("the theme mode commands", () =>
        it("set theme.mode without opening a settings view", async () => {
          const workspaceElement = lumine.views.getView(lumine.workspace);

          lumine.commands.dispatch(workspaceElement, "settings-view:use-dark-mode");
          expect(lumine.config.get("theme.mode")).toBe("dark");

          lumine.commands.dispatch(workspaceElement, "settings-view:use-light-mode");
          expect(lumine.config.get("theme.mode")).toBe("light");

          lumine.commands.dispatch(workspaceElement, "settings-view:use-system-mode");
          expect(lumine.config.get("theme.mode")).toBe("system");
        }));

      describe("settings-view:uninstall-themes", () =>
        it("opens the settings view to the themes page", async () => {
          await openWithCommand("settings-view:uninstall-themes");
          expect(lumine.workspace.getActivePaneItem().activePanel).toEqual({
            name: "Themes",
            options: { uri: "lumine://config/themes" },
          });
        }));

      describe("settings-view:uninstall-packages", () =>
        it("opens the settings view to the install page", async () => {
          await openWithCommand("settings-view:uninstall-packages");
          expect(lumine.workspace.getActivePaneItem().activePanel).toEqual({
            name: "Packages",
            options: { uri: "lumine://config/packages" },
          });
        }));

      describe("settings-view:install-packages-and-themes", () =>
        it("opens the settings view to the install page", async () => {
          await openWithCommand("settings-view:install-packages-and-themes");
          expect(lumine.workspace.getActivePaneItem().activePanel).toEqual({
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

      const expectActivePanelToBeKeyboardScrollable = function () {
        const activePanel = settingsView.panelsByName[settingsView.activePanel.name];
        const scroll = spyOn(activePanel.element, "scrollTo").and.callThrough();
        lumine.commands.dispatch(activePanel.element, "core:page-down");
        expect(scroll).toHaveBeenCalledTimes(1);
        lumine.commands.dispatch(activePanel.element, "core:page-up");
        expect(scroll).toHaveBeenCalledTimes(2);
      };

      beforeEach(() => (settingsView = null));

      it("opens the settings to the correct panel with lumine://config/<panel-name> and that panel is keyboard-scrollable", async () => {
        settingsView = await lumine.workspace.open("lumine://config");

        await new Promise((done) => process.nextTick(done));
        expect(settingsView.activePanel).toEqual({ name: "Core", options: {} });
        expect(focusIsWithinActivePanel()).toBe(true);
        expectActivePanelToBeKeyboardScrollable();

        settingsView = await lumine.workspace.open("lumine://config/editor");

        await timeoutPromise(1);
        expect(settingsView.activePanel).toEqual({
          name: "Editor",
          options: { uri: "lumine://config/editor" },
        });
        expect(focusIsWithinActivePanel()).toBe(true);
        expectActivePanelToBeKeyboardScrollable();

        settingsView = await lumine.workspace.open("lumine://config/keybindings");

        await timeoutPromise(1);
        expect(settingsView.activePanel).toEqual({
          name: "Keybindings",
          options: { uri: "lumine://config/keybindings" },
        });
        expect(focusIsWithinActivePanel()).toBe(true);
        expectActivePanelToBeKeyboardScrollable();

        settingsView = await lumine.workspace.open("lumine://config/packages");

        await timeoutPromise(1);
        expect(settingsView.activePanel).toEqual({
          name: "Packages",
          options: { uri: "lumine://config/packages" },
        });
        expect(focusIsWithinActivePanel()).toBe(true);
        expectActivePanelToBeKeyboardScrollable();

        settingsView = await lumine.workspace.open("lumine://config/themes");

        await timeoutPromise(1);
        expect(settingsView.activePanel).toEqual({
          name: "Themes",
          options: { uri: "lumine://config/themes" },
        });
        expect(focusIsWithinActivePanel()).toBe(true);
        expectActivePanelToBeKeyboardScrollable();

        settingsView = await lumine.workspace.open("lumine://config/updates");

        await timeoutPromise(1);
        // The legacy updates URI redirects to the Update panel.
        expect(settingsView.activePanel).toEqual({
          name: "Update",
          options: { uri: "lumine://config/updates" },
        });
        expect(focusIsWithinActivePanel()).toBe(true);
        expectActivePanelToBeKeyboardScrollable();

        settingsView = await lumine.workspace.open("lumine://config/install");

        let hasSystemPanel;
        await timeoutPromise(1);
        expect(settingsView.activePanel).toEqual({
          name: "Install",
          options: { uri: "lumine://config/install" },
        });
        expect(focusIsWithinActivePanel()).toBe(true);
        expectActivePanelToBeKeyboardScrollable();
        hasSystemPanel = settingsView.panelsByName["System"] != null;

        if (hasSystemPanel) {
          settingsView = await lumine.workspace.open("lumine://config/system");

          await timeoutPromise(1);
          expect(settingsView.activePanel).toEqual({
            name: "System",
            options: { uri: "lumine://config/system" },
          });
          expect(focusIsWithinActivePanel()).toBe(true);
          expectActivePanelToBeKeyboardScrollable();
        }
      });

      it("opens the package settings view with lumine://config/packages/<package-name>", async () => {
        await lumine.packages.activatePackage(
          path.join(__dirname, "fixtures", "package-with-readme"),
        );

        settingsView = await lumine.workspace.open("lumine://config/packages/package-with-readme");

        await new Promise((done) => process.nextTick(done));
        expect(settingsView.activePanel).toEqual({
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
        jasmine.useRealClock();
        await lumine.packages.activate();
        await lumine.packages.activatePackage(
          path.join(__dirname, "fixtures", "package-with-readme"),
        );
        let settingsView = await lumine.workspace.open(
          "lumine://config/packages/package-with-readme",
        );

        await wait(10);

        const detailInitial = settingsView.getOrCreatePanel("package-with-readme");
        expect(detailInitial).toBeTruthy();

        await lumine.packages.deactivatePackage("package-with-readme");
        await lumine.packages.activatePackage(
          path.join(__dirname, "fixtures", "package-with-readme"),
        );
        await lumine.workspace.open("lumine://config/packages/package-with-readme");

        // The panel the reader has open is the one that must reflect the change,
        // so it stays and updates itself rather than being dropped and rebuilt
        // on the next visit — which left this one stale and orphaned in the DOM.
        expect(settingsView.getOrCreatePanel("package-with-readme")).toBe(detailInitial);
        expect(settingsView.refs.panels.contains(detailInitial.element)).toBe(true);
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

        expect(detailAfterRename).not.toBe(detailInitial);
        expect(detailAfterRename.pack.name).toBe("new-package-name");
        expect(settingsView.panelsByName[`origin:${originKey}`]).toBe(detailAfterRename);
      });

      it("passes the URI to a pane's beforeShow() method on settings view initialization", async () => {
        const InstallPanel = requireActive("./lib/install-panel");
        spyOn(InstallPanel.prototype, "beforeShow");

        settingsView = await lumine.workspace.open("lumine://config/install/package:something");

        await conditionPromise(
          () => settingsView.activePanel != null,
          "The activePanel should be set",
          5000,
        );

        expect(settingsView.activePanel).toEqual({
          name: "Install",
          options: { uri: "lumine://config/install/package:something" },
        });
        expect(InstallPanel.prototype.beforeShow).toHaveBeenCalledWith({
          uri: "lumine://config/install/package:something",
        });
      });

      it("passes the URI to a pane's beforeShow() method after initialization", async () => {
        const InstallPanel = requireActive("./lib/install-panel");
        spyOn(InstallPanel.prototype, "beforeShow");

        settingsView = await lumine.workspace.open("lumine://config");

        await new Promise((done) => process.nextTick(done));

        expect(settingsView.activePanel).toEqual({ name: "Core", options: {} });

        settingsView = await lumine.workspace.open("lumine://config/install/package:something");

        await timeoutPromise(1);
        expect(settingsView.activePanel).toEqual({
          name: "Install",
          options: { uri: "lumine://config/install/package:something" },
        });
        expect(InstallPanel.prototype.beforeShow).toHaveBeenCalledWith({
          uri: "lumine://config/install/package:something",
        });
      });
    });

    describe("when the package is then deactivated", function () {
      beforeEach(() => (settingsView = null));

      it("calls the dispose method on all panels", async () => {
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
        panels.forEach((panel, index) => spyOn(panel, teardown[index]));

        await lumine.packages.deactivatePackage("settings-view");

        panels.forEach((panel, index) => {
          expect(panel[teardown[index]]).toHaveBeenCalled();
        });
      });
    });
  });

  describe("opening a search result", () => {
    it("routes settings that live outside the Core panel", async () => {
      spyOn(settingsView, "showPanel");
      spyOn(settingsView, "revealSetting");

      settingsView.openSetting("core.themes");
      expect(settingsView.showPanel).toHaveBeenCalledWith("Themes", {
        uri: "lumine://config/themes",
      });

      settingsView.openSetting("core.uriHandlerRegistration");
      expect(settingsView.showPanel).toHaveBeenCalledWith("URI Handling", {
        uri: "lumine://config/uri-handling",
      });

      settingsView.openSetting("editor.tabLength");
      expect(settingsView.showPanel).toHaveBeenCalledWith("Editor", {
        uri: "lumine://config/editor",
      });
    });

    it("persists recently opened settings across package generations", async () => {
      spyOn(settingsView, "showPanel");
      spyOn(settingsView, "revealSetting");
      await settingsView.openSetting("editor.fontSize");
      await lumine.packages.deactivatePackage("settings-view");
      const pack = await lumine.packages.activatePackage("settings-view");
      const requireCurrent = createRequire(path.join(pack.path, "package.json"));
      expect(requireCurrent("./lib/recent-settings").getPaths()).toEqual(["editor.fontSize"]);
    });

    it("records the setting as recently opened, most recent first", async () => {
      spyOn(settingsView, "showPanel");
      spyOn(settingsView, "revealSetting");

      await settingsView.openSetting("editor.fontSize");
      await settingsView.openSetting("core.closeDeletedFileTabs");
      await settingsView.openSetting("editor.fontSize");

      expect(recentSettings.getPaths()).toEqual(["editor.fontSize", "core.closeDeletedFileTabs"]);
    });

    it("expands, scrolls to, focuses, and highlights a nested setting", async () => {
      const panelElement = document.createElement("div");
      const section = document.createElement("section");
      section.classList.add("sub-section", "collapsed");
      const target = document.createElement("div");
      target.dataset.settingKey = "example.group.enabled";
      target.scrollIntoView = jasmine.createSpy("scrollIntoView");
      const input = document.createElement("input");
      target.appendChild(input);
      section.appendChild(target);
      panelElement.appendChild(section);
      jasmine.attachToDOM(panelElement);

      settingsView.panelsByName.Example = {
        element: panelElement,
        destroy: () => panelElement.remove(),
      };
      settingsView.activePanel = { name: "Example", options: {} };

      expect(settingsView.revealSetting("example.group.enabled")).toBe(true);
      expect(section).not.toHaveClass("collapsed");
      expect(target).toHaveClass("search-settings-match");
      expect(target.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
      expect(document.activeElement).toBe(input);
    });
  });

  describe("when the active theme has settings", function () {
    let panel = null;

    beforeEach(async () => {
      jasmine.useRealClock();
      lumine.packages.packageDirPaths.push(path.join(__dirname, "fixtures"));
      lumine.packages.loadPackage("ui-theme-with-config");
      lumine.packages.loadPackage("syntax-theme-with-config");
      lumine.config.set("theme.mode", "dark");
      lumine.config.set("theme.dark", ["ui-theme-with-config", "syntax-theme-with-config"]);

      const reloadedHandler = jasmine.createSpy("reloadedHandler");
      lumine.themes.onDidChangeActiveThemes(reloadedHandler);
      lumine.themes.activatePackages();

      await conditionPromise(() => {
        return reloadedHandler.calls.count() === 1;
      }, "themes to be reloaded");

      settingsView.showPanel("Themes");
      panel = settingsView.element.querySelector(".themes-panel");
    });

    afterEach(() => lumine.themes.unwatchUserStylesheet());

    describe("when the UI theme's settings button is clicked", () => {
      it("navigates to that theme's detail view", async () => {
        jasmine.attachToDOM(settingsView.element);
        expect(panel.querySelector(".dark-ui-theme-settings")).toBeVisible();

        panel.querySelector(".dark-ui-theme-settings").click();
        const packageDetail = settingsView.element.querySelector(".package-detail li.active");
        expect(packageDetail.textContent).toBe("UI Theme With Config");
      });
    });

    describe("when the syntax theme's settings button is clicked", () => {
      it("navigates to that theme's detail view", async () => {
        jasmine.attachToDOM(settingsView.element);
        expect(panel.querySelector(".dark-syntax-theme-settings")).toBeVisible();

        panel.querySelector(".dark-syntax-theme-settings").click();
        const packageDetail = settingsView.element.querySelector(".package-detail li.active");
        expect(packageDetail.textContent).toBe("Syntax Theme With Config");
      });
    });
  });
});
