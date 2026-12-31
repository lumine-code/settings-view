const assert = require("node:assert/strict");
const { beforeEach, afterEach, describe, it } = require("node:test");
const path = require("node:path");
const { createRequire } = require("node:module");

const frame = () => new Promise(requestAnimationFrame);
const tick = () => new Promise(process.nextTick);
const rows = (n) =>
  Array.from({ length: n }, (_, index) => ({
    source: path.join(lumine.application.getResourcePath(), "keymaps", "base.json"),
    keystrokes: "ctrl-" + String(index).padStart(4, "0"),
    command: "spec:action-" + index,
    selector: "lumine-text-editor",
  }));

describe("Settings panel navigation", () => {
  let view, requireActive, scope;

  beforeEach(async () => {
    const root = path.resolve(__dirname, "../..");
    const loaded = lumine.packages.getLoadedPackage("settings-view");
    if (loaded && path.resolve(loaded.path) !== root)
      await lumine.packages.unloadPackage("settings-view");
    const pack = await lumine.packages.activatePackage(root);
    requireActive = createRequire(path.join(pack.path, "package.json"));
    scope = requireActive("./lib/settings/scope-context");
    scope.setModifiedOnly(false);
    scope.setTarget("global");
    scope.set(null);
    lumine.config.set("settings-view.packageCatalogs", []);
    lumine.config.set("settings-view.enableSettingsSearch", true);
    const workspace = lumine.workspace.getElement();
    workspace.style.cssText = "width:940px;height:520px";
    globalThis.attachToDOM(workspace);
    view = await lumine.workspace.open("lumine://config/search");
    await globalThis.conditionPromise(() => view.activePanel?.name === "Search");
  });

  afterEach(async () => {
    if (view && !view.destroyed) await view.destroy();
    scope.setModifiedOnly(false);
    scope.setTarget("global");
    scope.set(null);
  });

  it("initializes the requested section before the browser can paint the empty shell", async (t) => {
    const SettingsView = requireActive("./lib/settings-view");
    const incoming = new SettingsView({ packageManager: view.packageManager });
    t.after(() => incoming.destroy());
    incoming.showPanelForURI("lumine://config/editor");
    await Promise.resolve();
    assert.equal(incoming.activePanel?.name, "Editor");
    assert.ok(incoming.refs.panels.querySelector(".settings-chapter"));
    // Scrollbars bind before the view is connected. Guessing from its
    // ancestors would reserve an inline gutter until the next layout.
    const port = incoming.panelsByName.Editor.element;
    assert.ok(!port.isConnected);
    assert.equal(lumine.scrollbars.attach(port).layout, "overlay");
    assert.equal(port.classList.contains("lumine-scrollport-gutter"), false);
  });

  it("keeps a later focus choice while the first panel is still being initialized", async (t) => {
    const SettingsView = requireActive("./lib/settings-view");
    const incoming = new SettingsView({ packageManager: view.packageManager });
    t.after(() => incoming.destroy());
    incoming.showPanelForURI("lumine://config/editor");
    globalThis.attachToDOM(incoming.element);
    const field = document.createElement("input");
    globalThis.attachToDOM(field);
    field.focus();
    assert.ok(document.activeElement === field, "the newer input owns focus");
    await Promise.resolve();
    assert.equal(incoming.activePanel?.name, "Editor");
    assert.ok(incoming.refs.panels.querySelector(".settings-chapter"));
    assert.ok(document.activeElement === field, "panel initialization left focus alone");
  });

  it("includes the space between stacked shortcut cards in the measured row height", async (t) => {
    const keys = rows(900);
    t.mock.method(lumine.keymaps, "getKeyBindings", () => keys.slice());
    view.showPanel("Keybindings");
    const panel = view.panelsByName.Keybindings;
    panel.element.style.cssText = "width:556px;height:340px;flex:none";
    await globalThis.waitForFrames(() => panel.viewport?.elementAt(1));
    const first = panel.viewport.elementAt(0).getBoundingClientRect();
    const second = panel.viewport.elementAt(1).getBoundingClientRect();
    assert.equal(getComputedStyle(panel.refs.keybindingsTable).display, "block");
    assert.ok(panel.viewport.estimate > 100);
    assert.ok(Math.abs(second.top - first.bottom) < 1);
    assert.ok(first.height > 100);
  });

  if (process.platform === "win32" && require("lumine").WinShell) {
    it("keeps a clicked shell option when the initial read completes later", async (t) => {
      const { WinShell } = require("lumine");
      const WindowsIntegration = requireActive("./lib/panels/system-windows-panel");
      const reads = new Map();
      for (const option of [
        WinShell.fileHandler,
        WinShell.fileContextMenu,
        WinShell.folderContextMenu,
        WinShell.folderBackgroundContextMenu,
      ]) {
        t.mock.method(option, "isRegistered", (callback) => reads.set(option, callback));
        t.mock.method(option, "register", (callback) => callback());
        t.mock.method(option, "deregister", (callback) => callback());
      }
      const panel = new WindowsIntegration();
      t.after(() => panel.destroy());
      for (const field of [
        panel.refs.fileHandlerCheckbox,
        panel.refs.fileContextMenuCheckbox,
        panel.refs.folderContextMenuCheckbox,
      ]) {
        const label = field.getAttribute("aria-labelledby");
        assert.equal(label, field.id + "-title");
        assert.ok(panel.element.querySelector("#" + CSS.escape(label))?.textContent.trim());
      }
      panel.refs.fileHandlerCheckbox.click();
      assert.equal(WinShell.fileHandler.register.mock.callCount(), 1);
      reads.get(WinShell.fileHandler)(false);
      assert.ok(panel.refs.fileHandlerCheckbox.checked);
      reads.get(WinShell.fileContextMenu)(true);
      assert.ok(panel.refs.fileContextMenuCheckbox.checked);
    });
  }

  if (["win32", "darwin"].includes(process.platform)) {
    it("keeps the newest URI handler state after an older response", async (t) => {
      const panelType = requireActive("./lib/panels/uri-handler-panel");
      const first = Promise.withResolvers();
      const reading = t.mock.method(
        lumine.application,
        "isDefaultProtocolClient",
        async () => true,
      );
      reading.mock.mockImplementationOnce(() => first.promise);
      t.mock.method(lumine.application, "setAsDefaultProtocolClient", async () => true);
      const panel = new panelType();
      t.after(() => panel.destroy());
      await panel.handleBecomeProtocolClient({ preventDefault() {} });
      assert.equal(panel.isDefaultProtocolClient, true);
      first.resolve(false);
      await tick();
      await frame();
      assert.equal(panel.isDefaultProtocolClient, true);
      assert.equal(panel.element.querySelector("button.btn-primary").disabled, true);
    });
  }

  it("keeps the active route current when opening a previously visited URI", async () => {
    view.showPanel("Editor");
    const same = await lumine.workspace.open("lumine://config/search");
    assert.ok(same === view);
    assert.equal(view.activePanel.name, "Search");
    await lumine.workspace.open("lumine://config/editor");
    view.showPanel("Git");
    await lumine.workspace.open("lumine://config/editor");
    assert.equal(view.activePanel.name, "Editor");
    assert.equal(view.getURI(), "lumine://config/editor");
  });

  it("keeps the active header mounted when selecting the same sidebar panel again", () => {
    view.showPanel("Editor");
    const actions = view.refs.heading.querySelector(".settings-scope-tools");
    const observer = new MutationObserver(() => {});
    observer.observe(view.refs.heading, { subtree: true, childList: true });
    view.showPanel("Editor");
    const removed = observer
      .takeRecords()
      .some(({ removedNodes }) => [...removedNodes].includes(actions));
    observer.disconnect();
    assert.ok(actions);
    assert.equal(removed, false);
  });

  it("ignores outdated catalog results immediately after editing the Install query", async (t) => {
    const gate = Promise.withResolvers();
    t.mock.method(view.packageManager, "getCatalogClient", () => ({}));
    t.mock.method(view.packageManager, "getAvatarCache", () => ({ avatar() {} }));
    view.showPanel("Install");
    const panel = view.panelsByName.Install;
    panel.catalogPromise = gate.promise;
    panel.catalogPackages = [
      { name: "first", repository: "fixture/first" },
      { name: "next", repository: "fixture/next" },
    ];
    panel.refs.searchEditor.setText("first");
    const result = panel.searchCatalog("first");
    panel.refs.searchEditor.setText("next");
    gate.resolve();
    await result;
    assert.equal(panel.catalogPackageCards.length, 0);
    assert.equal(panel.refs.resultsContainer.inert, true);
    await lumine.commands.dispatch(panel.refs.searchEditor.element, "core:confirm");
    assert.deepEqual(
      panel.catalogPackageCards.map((card) => card.pack.name),
      ["next"],
    );
    assert.equal(panel.refs.resultsContainer.inert, false);
    assert.equal(panel.refs.resultsContainer.dataset.scrollbar, "none");
    assert.equal(panel.refs.browseContainer.dataset.scrollbar, "none");
    assert.equal(
      getComputedStyle(panel.refs.resultsContainer.firstElementChild).contentVisibility,
      "auto",
    );
  });

  it("retires the old manual repository preview before the debounce interval elapses", async (t) => {
    const gate = Promise.withResolvers();
    const hydrateManualSource = t.mock.fn(() => gate.promise);
    t.mock.method(view.packageManager, "getCatalogClient", () => ({ hydrateManualSource }));
    t.mock.method(view.packageManager, "getAvatarCache", () => ({ avatar() {} }));
    view.showPanel("Install");
    const panel = view.panelsByName.Install;
    panel.refs.searchEditor.setText("fixture/first");
    panel.performSearch();
    assert.equal(hydrateManualSource.mock.callCount(), 1);
    const previous = panel.currentGitPackageCard;
    panel.refs.searchEditor.setText("fixture/next");
    gate.resolve({ name: "first", repository: "fixture/first" });
    await tick();
    assert.equal(previous.destroyed, true);
    assert.ok(!panel.currentGitPackageCard);
    assert.equal(panel.refs.resultsContainer.inert, true);
  });

  it("coalesces repeated updates without replacing the focused card", async (t) => {
    const records = [{ name: "one", repository: "fixture/one", latestSha: "a".repeat(40) }];
    t.mock.method(view.packageManager, "getGitPackageUpdates", async () => records);
    t.mock.method(view.packageManager, "getAvatarCache", () => ({ avatar() {} }));
    view.showPanel("Update");
    const panel = view.panelsByName.Update;
    await panel.loadPromise;
    const previous = panel.packageCards[0];
    assert.equal(panel.refs.updatesContainer.dataset.scrollbar, "none");
    assert.equal(getComputedStyle(previous.element.parentElement).contentVisibility, "auto");
    previous.element.tabIndex = -1;
    previous.element.focus();
    panel.displayUpdates(records.map((record) => ({ ...record })));
    assert.ok(panel.packageCards[0] === previous);
    assert.ok(document.activeElement === previous.element);
    panel.displayUpdates([{ ...records[0], latestSha: "b".repeat(40) }]);
    assert.ok(panel.packageCards[0] !== previous);
    assert.equal(previous.destroyed, true);
  });

  for (const name of ["Packages", "Themes"]) {
    it(
      "waits to build " + name + " cards when the inventory finishes in a hidden section",
      async (t) => {
        const gate = Promise.withResolvers();
        t.mock.method(view.packageManager, "getInstalled", () => gate.promise);
        t.mock.method(view.packageManager, "getOutdated", async () => []);
        t.mock.method(view.packageManager, "getAvatarCache", () => ({ avatar() {} }));
        view.showPanel(name);
        const panel = view.panelsByName[name];
        const render = t.mock.method(panel, "createPackageCard");
        view.showPanel("Editor");
        gate.resolve({
          core: [],
          git: [],
          user: [],
          dev: [
            { name: "fixture-pkg", repository: "fixture/pkg" },
            { name: "fixture-theme", repository: "fixture/theme", theme: "ui" },
          ],
        });
        await tick();
        assert.equal(render.mock.callCount(), 0);
        view.showPanel(name);
        assert.equal(render.mock.callCount(), 1);
        assert.equal(
          panel.itemViews.getViews()[0].pack.name,
          name === "Packages" ? "fixture-pkg" : "fixture-theme",
        );
      },
    );
  }

  it("applies only the last hidden update list and cancels an older direct request", async (t) => {
    const gate = Promise.withResolvers();
    t.mock.method(view.packageManager, "getGitPackageUpdates", () => gate.promise);
    t.mock.method(view.packageManager, "getAvatarCache", () => ({ avatar() {} }));
    view.showPanel("Update");
    const panel = view.panelsByName.Update;
    const render = t.mock.method(panel, "displayUpdates");
    view.showPanel("Editor");
    for (const name of ["first", "second"])
      view.packageManager.replaceAvailableUpdates([{ name, repository: "fixture/" + name }]);
    gate.resolve([{ name: "stale", repository: "fixture/stale" }]);
    await panel.loadPromise;
    assert.equal(render.mock.callCount(), 0);
    view.showPanel("Update");
    assert.equal(render.mock.callCount(), 1);
    assert.equal(panel.packageCards[0].pack.name, "second");
  });

  it("does not run a debounced settings search in another panel and publishes the latest query on return", async (t) => {
    const search = view.panelsByName.Search;
    const filter = t.mock.method(search, "filterSettings");
    const editor = search.refs.searchEditor;
    const stopped = new Promise((resolve) => editor.onDidStopChanging(resolve));
    editor.setText("tab");
    view.showPanel("Editor");
    editor.setText("editor: scroll");
    await stopped;
    assert.equal(filter.mock.callCount(), 0);
    view.showPanel("Search");
    assert.equal(filter.mock.callCount(), 1);
    assert.ok(search.searchResults.some((result) => result.setting.path === "editor.scrollZone"));
  });

  it("preserves result links on an equivalent search and invalidates their displayed metadata", () => {
    const search = view.panelsByName.Search;
    search.refs.searchEditor.setText("font");
    search.matchSettings();
    const link = search.refs.searchResults.querySelector(".search-result-link");
    link.focus();
    search.matchSettings();
    assert.ok(search.refs.searchResults.querySelector(".search-result-link") === link);
    assert.ok(document.activeElement === link);
    lumine.config.set("settings-view.searchSettingsMetadata", true);
    search.matchSettings();
    assert.match(search.refs.searchResults.querySelector(".search-id").textContent, /search score/);
  });

  it("defers changes to Modified while the settings search is covered by another tab", async (t) => {
    const search = view.panelsByName.Search;
    const filter = t.mock.method(search, "filterSettings");
    const pane = lumine.workspace.paneForItem(view);
    await lumine.workspace.open();
    scope.setModifiedOnly(true);
    lumine.config.set("editor.fontSize", 22);
    scope.setTarget("window");
    lumine.config.set("editor.tabLength", 5, { local: true });
    await frame();
    await frame();
    assert.equal(filter.mock.callCount(), 0);
    pane.activateItem(view);
    await globalThis.waitForFrames(() => filter.mock.callCount() > 0);
    assert.equal(search.refs.searchEditor.getText(), "@modified");
    const matches = search.searchResults.map((item) => item.setting.path);
    assert.ok(matches.includes("editor.tabLength"));
    assert.ok(!matches.includes("editor.fontSize"));
  });

  it("keeps a scrolled settings section inert until its tab returns", async () => {
    const pane = lumine.workspace.paneForItem(view);
    const editor = await lumine.workspace.open();
    pane.activateItem(view);
    view.showPanel("Editor");
    const panel = view.panelsByName.Editor.element;
    await frame();
    panel.scrollTop = 570;
    await frame();
    const top = panel.scrollTop;
    const title = view.refs.chapterName.textContent;
    assert.ok(top > 0 && title);
    pane.activateItem(editor);
    assert.ok(view.element.hasAttribute("data-pane-layout-inactive"));
    assert.ok(!view.element.hasAttribute("tabindex"));
    view.element.focus();
    panel.focus();
    assert.ok(editor.getElement().contains(document.activeElement), "the editor kept focus");
    pane.activateItem(view);
    assert.ok(!view.element.hasAttribute("data-pane-layout-inactive"));
    assert.ok(panel.contains(document.activeElement), "the visible section received focus");
    assert.equal(panel.scrollTop, top);
    assert.equal(view.refs.chapterName.textContent, title);
    await frame();
    assert.equal(panel.scrollTop, top);
  });

  for (const count of [160, 900]) {
    it(
      "defers a pending first batch of " + count + " shortcuts while the tab is covered",
      async (t) => {
        const keys = rows(count);
        t.mock.method(lumine.keymaps, "getKeyBindings", () => keys.slice());
        const pane = lumine.workspace.paneForItem(view);
        const editor = await lumine.workspace.open();
        pane.activateItem(view);
        view.showPanel("Keybindings");
        const panel = view.panelsByName.Keybindings;
        assert.ok(panel.renderNextBatch);
        pane.activateItem(editor);
        await frame();
        await frame();
        assert.equal(panel.refs.keybindingRows.childElementCount, 0, "no hidden render");
        pane.activateItem(view);
        await globalThis.waitForFrames(() => !panel.renderNextBatch);
        assert.ok(panel.refs.keybindingRows.childElementCount > 0);
        assert.equal(panel.refs.keybindingsTable.getAttribute("aria-rowcount"), String(count + 1));
        assert.ok(
          panel.element.contains(document.activeElement),
          "the search field received focus",
        );
      },
    );
  }

  it("retires a queued setting reveal after switching away and back to the same section", async (t) => {
    view.showPanel("Editor");
    const reveal = t.mock.method(view, "revealSetting");
    const saving = view.openSetting("editor.fontSize");
    view.showPanel("Core");
    view.showPanel("Editor");
    await tick();
    await saving;
    assert.equal(reveal.mock.callCount(), 0);
    const next = view.openSetting("editor.tabLength");
    await tick();
    await next;
    assert.deepEqual(globalThis.callArgs(reveal), [["editor.tabLength"]]);
  });

  it("leaves a newer focus and scroll position alone when a setting reveal is pending", async () => {
    view.showPanel("Editor");
    const panel = view.panelsByName.Editor.element;
    await frame();
    const saving = view.openSetting("editor.fontSize");
    const field = document.createElement("input");
    globalThis.attachToDOM(field);
    field.focus();
    panel.scrollTop = panel.scrollHeight;
    const before = panel.scrollTop;
    assert.ok(before > 0, "the last section is reachable");
    assert.ok(document.activeElement === field, "the newer input owns focus");
    await tick();
    await saving;
    assert.ok(document.activeElement === field, "the delayed reveal left focus alone");
    assert.equal(panel.scrollTop, before);
  });

  it("keeps an unchanged keymap and its deep scroll position on a hidden reload", async (t) => {
    const keys = rows(900);
    const query = t.mock.method(lumine.keymaps, "getKeyBindings", () => keys.slice());
    view.showPanel("Keybindings");
    const panel = view.panelsByName.Keybindings;
    await globalThis.waitForFrames(() => panel.viewport);
    const original = panel.viewport.reveal(702);
    await frame();
    await frame();
    const before = panel.element.scrollTop;
    assert.ok(before > 5000);
    assert.ok(original?.isConnected);
    const top = original.getBoundingClientRect().top;
    const publish = t.mock.method(panel.viewport, "setItems");
    view.showPanel("Editor");
    keys[702] = { ...keys[702] };
    query.mock.resetCalls();
    for (let i = 0; i < 6; i++) lumine.keymaps.emitter.emit("did-reload-keymap");
    await frame();
    assert.equal(query.mock.callCount(), 0);
    view.showPanel("Keybindings");
    await frame();
    assert.ok(Math.abs(original.getBoundingClientRect().top - top) <= 1);
    await frame();
    assert.equal(query.mock.callCount(), 1);
    assert.equal(publish.mock.callCount(), 0);
    assert.ok(panel.viewport.elementAt(702) === original);
    assert.ok(Math.abs(panel.element.scrollTop - before) <= 1);
    const copy = t.mock.method(panel, "copyKeyBinding", () => {});
    original.querySelector("button").click();
    assert.ok(copy.mock.calls[0].arguments[0] === keys[702]);
  });

  it("keeps the first visible shortcut at the same inset after resizing the hidden section", async (t) => {
    const keys = rows(900);
    t.mock.method(lumine.keymaps, "getKeyBindings", () => keys.slice());
    view.showPanel("Keybindings");
    const panel = view.panelsByName.Keybindings;
    const port = panel.element;
    port.style.cssText = "width:720px;height:420px;flex:none";
    await globalThis.waitForFrames(() => panel.viewport);
    panel.viewport.reveal(702);
    await frame();
    await frame();
    const first = () => {
      const top = port.getBoundingClientRect().top;
      return [...panel.refs.keybindingRows.querySelectorAll("tr[data-command]")].find(
        (row) => row.getBoundingClientRect().bottom > top,
      );
    };
    const anchor = first();
    assert.ok(anchor);
    const inset = () => anchor.getBoundingClientRect().top - port.getBoundingClientRect().top;
    const before = inset();
    view.showPanel("Editor");
    port.style.height = "320px";
    lumine.keymaps.emitter.emit("did-reload-keymap");
    view.showPanel("Keybindings");
    for (let i = 0; i < 3; i++) {
      await frame();
      assert.ok(first() === anchor, "first visible shortcut changed");
      assert.ok(Math.abs(inset() - before) <= 1, "shortcut jumped on return");
    }
  });

  it("keeps a visible shortcut at the same offset when a large keymap changes above it", async (t) => {
    const keys = rows(900);
    t.mock.method(lumine.keymaps, "getKeyBindings", () => keys.slice());
    view.showPanel("Keybindings");
    const panel = view.panelsByName.Keybindings;
    await globalThis.waitForFrames(() => panel.viewport);
    const original = panel.viewport.reveal(702);
    await frame();
    await frame();
    const top = original.getBoundingClientRect().top;
    keys.unshift({ ...keys[1], command: "spec:additional" });
    lumine.keymaps.emitter.emit("did-reload-keymap");
    assert.ok(original.isConnected);
    await frame();
    await frame();
    const changed = panel.viewport.elementAt(703);
    assert.ok(changed === original);
    assert.equal(changed.getAttribute("aria-rowindex"), "705");
    assert.ok(Math.abs(changed.getBoundingClientRect().top - top) <= 1);
    const copy = t.mock.method(panel, "copyKeyBinding", () => {});
    changed.querySelector("button").click();
    assert.ok(copy.mock.calls[0].arguments[0] === keys[703]);
  });

  it("skips redundant grouped shortcut mutations when the window stays in place", async (t) => {
    const keys = rows(900);
    for (const binding of keys) binding.keystrokes = "ctrl-a";
    t.mock.method(lumine.keymaps, "getKeyBindings", () => keys.slice());
    view.showPanel("Keybindings");
    const panel = view.panelsByName.Keybindings;
    await globalThis.waitForFrames(() => panel.viewport);
    await frame();
    const observer = new MutationObserver(() => {});
    observer.observe(panel.refs.keybindingRows, {
      subtree: true,
      attributeFilter: ["rowspan", "class"],
    });
    panel.viewport.update(true);
    assert.equal(observer.takeRecords().length, 0);
    observer.disconnect();
  });

  it("uses a single debounce for a color gesture and flushes before changing the scope", (t) => {
    const SettingsPanel = requireActive("./lib/settings/settings-panel");
    lumine.config.setSchema("gesture-spec", {
      type: "object",
      properties: { color: { type: "color", default: "#010203" } },
    });
    const panel = new SettingsPanel({ namespace: "gesture-spec" });
    t.after(() => panel.destroy());
    const toggle = panel.element.querySelector(".scope-override-toggle");
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change"));
    const input = panel.element.querySelector('[id="gesture-spec.color"]');
    const write = t.mock.method(panel, "setForSelector");
    for (const value of ["#112233", "#334455", "#556677"]) {
      input.value = value;
      input.dispatchEvent(new Event("change"));
    }
    assert.equal(write.mock.callCount(), 0);
    scope.set(".source.js");
    assert.equal(write.mock.callCount(), 1);
    assert.ok(lumine.config.get("gesture-spec.color").isEqual("#556677"));
    assert.equal(
      lumine.config.inspect("gesture-spec.color", { scopeSelector: ".source.js" }).hasOverride,
      false,
    );
  });
});
