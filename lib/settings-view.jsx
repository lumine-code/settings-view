/** @jsx etch.dom */
const path = require("path");
const etch = require("@lumine-code/etch");
const { CompositeDisposable, Disposable, Emitter } = require("lumine");

const GeneralPanel = require("./panels/general-panel");
const EditorPanel = require("./panels/editor-panel");
const GitSettingsPanel = require("./panels/git-settings-panel");
let PackageDetailView;
const notifyPackageError = require("./notify-error");
const recentSettings = require("./settings/recent-settings");
const scopeContext = require("./settings/scope-context");

function scopeSelectorFromURI(uri) {
  if (!uri) return null;
  const match = /[?&]scope=([^&]+)/.exec(uri);
  return match ? decodeURIComponent(match[1]) : null;
}

function uriWithScope(uri, selector) {
  const base = uri
    .replace(/([?&])scope=[^&]*(&|$)/, (_match, separator, next) => next && separator)
    .replace(/[?&]$/, "");
  if (!selector) return base;
  return `${base}${base.includes("?") ? "&" : "?"}scope=${encodeURIComponent(selector)}`;
}

module.exports = class SettingsView {
  canCopy() {
    return false;
  }

  getSingletonKey() {
    return "settings-view:main";
  }

  constructor({
    uri,
    packageManager,
    snippetsProvider,
    activePanel,
    scopeSelector,
    modifiedOnly,
  } = {}) {
    this.uri = uri;
    scopeContext.set(scopeSelector ?? scopeSelectorFromURI(uri) ?? null);
    if (modifiedOnly != null) scopeContext.setModifiedOnly(modifiedOnly);
    this.packageManager = packageManager;
    this.snippetsProvider = snippetsProvider;
    this.deferredPanel = activePanel;
    this.destroyed = false;
    this.panelsByName = {};
    this.panelCreateCallbacks = {};

    etch.initialize(this);
    this.emitter = new Emitter();
    this.disposables = new CompositeDisposable(this.emitter);
    this.disposables.add(
      scopeContext.onDidChange((selector) => {
        const oldURI = this.uri;
        this.uri = uriWithScope(oldURI || "lumine://config", selector);
        if (this.activePanel?.options?.uri) {
          this.activePanel.options.uri = uriWithScope(this.activePanel.options.uri, selector);
        }
        if (oldURI !== this.uri) this.emitter.emit("did-change-uri", { oldURI, newURI: this.uri });
      }),
    );

    // Surface every package install/uninstall/update failure as a single editor
    // notification. Centralized here — the PackageManager is shared across all
    // panels — so a failure raises exactly one notification instead of one per
    // panel that happens to be listening, and it can't be missed behind a
    // scrolled panel the way the old in-panel error boxes could.
    if (this.packageManager && typeof this.packageManager.on === "function") {
      for (const [event, message] of [
        ["package-install-failed", "Package installation failed"],
        ["theme-install-failed", "Theme installation failed"],
        ["package-uninstall-failed", "Package removal failed"],
        ["theme-uninstall-failed", "Theme removal failed"],
        ["package-update-failed", "Package update failed"],
        ["theme-update-failed", "Theme update failed"],
      ]) {
        this.disposables.add(
          this.packageManager.on(event, ({ error }) =>
            notifyPackageError(this.packageManager, error, message),
          ),
        );
      }
    }

    // A package detail panel is deliberately NOT dropped from the cache when its
    // package is activated or deactivated: that left the panel already on screen
    // untouched (only a trip out and back showed the change) and orphaned its
    // element and subscriptions here. The detail view keeps itself current.

    process.nextTick(() => this.initializePanels());
  }

  update() {}

  destroy() {
    // Package deactivation and pane teardown can both destroy the same view.
    // Etch handles repeated DOM cleanup, but our panels must be disposed once.
    if (this.destroyed) return etch.destroy(this);
    this.destroyed = true;
    clearTimeout(this.revealSettingTimeout);
    this.disposables.dispose();
    for (let name in this.panelsByName) {
      const panel = this.panelsByName[name];
      panel.destroy();
    }

    return etch.destroy(this);
  }

  render() {
    return (
      <div className="settings-view pane-item" dataset={{ scrollbarKind: "panel" }} tabIndex="-1">
        <div className="config-menu" ref="sidebar">
          <ul className="panels-menu nav nav-pills nav-stacked" ref="panelMenu">
            <div className="panel-menu-separator" ref="menuSeparator" />
          </ul>
          <div className="button-area">
            <button className="btn btn-default icon icon-link-external" ref="openConfigDirectory">
              Open Config Folder
            </button>
          </div>
          <div
            className="config-toc hidden"
            attributes={{ "data-scroll-wheel": "" }}
            ref="tableOfContents"
          />
        </div>
        {/* The tabindex attr below ensures that clicks in a panel item won't
        cause this view to gain focus. This is important because when this view
        gains focus (e.g. immediately after lumine displays it), it focuses the
        currently active panel item. If that focusing causes the active panel to
        scroll (e.g. because the active panel itself passes focus on to a search
        box at the top of a scrolled panel), then the browser will not fire the
        click event on the element within the panel on which the user originally
        clicked (e.g. a package card). This would prevent us from showing a
        package detail view when clicking on a package card. Phew! */}
        <div className="panels" tabIndex="-1" ref="panels" />
      </div>
    );
  }

  // This prevents the view being actually disposed when closed
  // If you remove it you will need to ensure the cached settingsView
  // in main.coffee is correctly released on close as well...
  onDidChangeTitle() {
    return new Disposable();
  }

  initializePanels() {
    if (this.destroyed || this.refs.panels.children.length > 1) {
      return;
    }

    const clickHandler = (event) => {
      const target = event.target.closest(".panels-menu li a, .panels-packages li a");
      if (target) {
        this.showPanel(target.closest("li").name);
      }
    };
    this.element.addEventListener("click", clickHandler);
    this.disposables.add(
      new Disposable(() => this.element.removeEventListener("click", clickHandler)),
    );

    const focusHandler = () => {
      this.focusActivePanel();
    };
    this.element.addEventListener("focus", focusHandler);
    this.disposables.add(
      new Disposable(() => this.element.removeEventListener("focus", focusHandler)),
    );

    const openConfigDirectoryClickHandler = () => {
      lumine.application.openWindow({ pathsToOpen: [lumine.getConfigDirPath()] });
    };
    this.refs.openConfigDirectory.addEventListener("click", openConfigDirectoryClickHandler);
    this.disposables.add(
      new Disposable(() =>
        this.refs.openConfigDirectory.removeEventListener("click", openConfigDirectoryClickHandler),
      ),
    );

    // Keep the shared settings controls ready for navigation. Load independent
    // panels only when a URI, a restored session or a click opens them.
    if (lumine.config.get("settings-view.enableSettingsSearch")) {
      this.addCorePanel(
        "Search",
        "search",
        () => new (require("./panels/search-settings-panel"))(this),
      );
    }

    this.addCorePanel("Core", "settings", () => new GeneralPanel());
    this.addCorePanel("Editor", "code", () => new EditorPanel());
    this.addCorePanel("Git", "git-branch", () => new GitSettingsPanel());
    if (lumine.config.getSchema("core.uriHandlerRegistration").type !== "any") {
      // "feature flag" based on core support for URI handling
      this.addCorePanel(
        "URI Handling",
        "link",
        () => new (require("./panels/uri-handler-panel"))(),
      );
    }
    if (process.platform === "win32" && require("lumine").WinShell != null) {
      this.addCorePanel(
        "System",
        "device-desktop",
        () => new (require("./panels/system-windows-panel"))(),
      );
    }
    this.addCorePanel(
      "Keybindings",
      "keyboard",
      () => new (require("./panels/keybindings-panel"))(),
    );
    this.addCorePanel(
      "Packages",
      "package",
      () => new (require("./panels/installed-packages-panel"))(this, this.packageManager),
    );
    this.addCorePanel(
      "Themes",
      "paintcan",
      () => new (require("./panels/themes-panel"))(this, this.packageManager),
    );
    this.addCorePanel(
      "Update",
      "cloud-download",
      () => new (require("./panels/updates-panel"))(this, this.packageManager),
    );
    this.addCorePanel(
      "Install",
      "plus",
      () => new (require("./panels/install-panel"))(this, this.packageManager),
    );

    this.showDeferredPanel();

    if (!this.activePanel) {
      // Default to the Search panel when it is available, otherwise Core.
      this.showPanel(this.panelCreateCallbacks["Search"] ? "Search" : "Core");
    }

    if (this.element.ownerDocument.body.contains(this.element)) {
      this.refs.sidebar.style.width = this.refs.sidebar.offsetWidth;
      // Panels are initialized on the next tick. Their first `focus()` call can
      // therefore happen before the view is attached, where the browser drops
      // it. Restore focus once attachment is certain so keyboard scrolling is
      // available immediately after opening Settings.
      this.focusActivePanel();
    }
  }

  serialize() {
    return {
      deserializer: "SettingsView",
      version: 2,
      activePanel: this.activePanel != null ? this.activePanel : this.deferredPanel,
      uri: this.uri,
      scopeSelector: scopeContext.get(),
      modifiedOnly: scopeContext.getModifiedOnly(),
    };
  }

  getPackages() {
    let bundledPackageMetadataCache;
    if (this.packages != null) {
      return this.packages;
    }

    this.packages = lumine.packages.getLoadedPackages();

    try {
      const packageMetadata = require(
        path.join(lumine.application.getResourcePath(), "package.json"),
      );
      bundledPackageMetadataCache = packageMetadata?.lumineMetadata?.packages;
    } catch {
      /* no bundled package metadata */
    }

    // Include disabled packages so they can be re-enabled from the UI
    const disabledPackages = lumine.config.get("core.disabledPackages") || [];
    for (const packageName of disabledPackages) {
      var metadata;
      const packagePath = lumine.packages.resolvePackagePath(packageName);
      if (!packagePath) {
        continue;
      }

      try {
        metadata = require(path.join(packagePath, "package.json"));
      } catch {
        if (bundledPackageMetadataCache && bundledPackageMetadataCache[packageName]) {
          metadata = bundledPackageMetadataCache[packageName].metadata;
        }
      }
      if (metadata == null) {
        continue;
      }

      const name = metadata.name != null ? metadata.name : packageName;
      if (!this.packages.some((pack) => pack.name === name)) {
        this.packages.push({ name, metadata, path: packagePath });
      }
    }

    this.packages.sort((pack1, pack2) => {
      const title1 = this.packageManager.getPackageTitle(pack1);
      const title2 = this.packageManager.getPackageTitle(pack2);
      return title1.localeCompare(title2);
    });

    return this.packages;
  }

  addCorePanel(name, iconName, panelCreateCallback) {
    const panelMenuItem = document.createElement("li");
    panelMenuItem.name = name;
    panelMenuItem.setAttribute("name", name);

    const a = document.createElement("a");
    a.classList.add("icon", `icon-${iconName}`);
    a.textContent = name;
    panelMenuItem.appendChild(a);

    this.refs.menuSeparator.parentElement.insertBefore(panelMenuItem, this.refs.menuSeparator);
    this.addPanel(name, panelCreateCallback);
  }

  addPanel(name, panelCreateCallback) {
    this.panelCreateCallbacks[name] = panelCreateCallback;
    if (this.deferredPanel && this.deferredPanel.name === name) {
      this.showDeferredPanel();
    }
  }

  getOrCreatePanel(name, options) {
    let panel = this.panelsByName[name];
    if (
      PackageDetailView &&
      panel instanceof PackageDetailView &&
      options &&
      options.pack &&
      this.packageDetailRevisionChanged(panel.pack, options.pack)
    ) {
      panel.destroy();
      delete this.panelsByName[name];
      panel = null;
    }
    if (panel) return panel;

    if (name in this.panelCreateCallbacks) {
      panel = this.panelCreateCallbacks[name]();
      delete this.panelCreateCallbacks[name];
    } else if (options && options.pack) {
      if (!options.pack.metadata) {
        options.pack.metadata = { ...options.pack };
      }
      PackageDetailView ??= require("./packages/package-detail-view");
      panel = new PackageDetailView(options.pack, this, this.packageManager, this.snippetsProvider);
    }
    if (panel) {
      this.panelsByName[name] = panel;
    }

    return panel;
  }

  packageDetailRevisionChanged(currentPack, nextPack) {
    const current = (currentPack && currentPack.metadata) || currentPack || {};
    const next = (nextPack && nextPack.metadata) || nextPack || {};
    const currentRef = current.selectedRef || {};
    const nextRef = next.selectedRef || {};
    return (
      current.name !== next.name ||
      current.resolvedSha !== next.resolvedSha ||
      currentRef.type !== nextRef.type ||
      currentRef.value !== nextRef.value
    );
  }

  makePanelMenuActive(name) {
    const previouslyActivePanel = this.refs.sidebar.querySelector(".active");
    if (previouslyActivePanel) {
      previouslyActivePanel.classList.remove("active");
    }

    const newActivePanel = Array.from(this.refs.sidebar.querySelectorAll("[name]")).find(
      (element) => element.getAttribute("name") === name,
    );
    if (newActivePanel) {
      newActivePanel.classList.add("active");
    }
  }

  focusActivePanel() {
    // Delegate to the panel rather than focusing its element: a panel that owns
    // a search or filter editor puts focus there, and focusing the scroll
    // container here would take it straight back off again. Every panel defines
    // `focus()`, and the ones without an input focus their own element.
    const panel = this.activePanel && this.panelsByName[this.activePanel.name];
    if (panel && panel.element.offsetWidth > 0) {
      // This is a focus restore, not a navigation, and the input a panel focuses
      // sits at its top: without this the browser would scroll it into view and
      // throw away where the user was reading.
      const { scrollTop } = panel.element;
      panel.focus();
      panel.element.scrollTop = scrollTop;
      return;
    }

    // No active panel yet (or it is not on screen): fall back to whichever
    // panel element is visible, so the view is still keyboard scrollable.
    for (let i = 0; i < this.refs.panels.children.length; i++) {
      const child = this.refs.panels.children[i];
      if (child.offsetWidth > 0) {
        child.focus();
      }
    }
  }

  showDeferredPanel() {
    if (this.deferredPanel) {
      const { name, options } = this.deferredPanel;
      this.showPanel(name, options);
    }
  }

  // Public: show a panel.
  //
  // * `name` {String} the name of the panel to show
  // * `options` {Object} an options hash. Will be passed to `beforeShow()` on
  //   the panel. Options may include (but are not limited to):
  //   * `uri` the URI the panel was launched from
  showPanel(name, options) {
    if (this.activePanel) {
      const prev = this.panelsByName[this.activePanel.name];
      if (prev) {
        prev.scrollPosition = prev.element.scrollTop;
      }
    }

    const panel = this.getOrCreatePanel(name, options);
    if (panel) {
      this.appendPanel(panel, options);
      this.makePanelMenuActive(name);
      this.setActivePanel(name, options);
      this.deferredPanel = null;
    } else {
      this.deferredPanel = { name, options };
    }
  }

  showPanelForURI(uri) {
    const selector = scopeSelectorFromURI(uri);
    if (selector != null) scopeContext.set(selector);
    const regex = /config\/([a-z]+)\/?([a-zA-Z0-9_-]+)?/i;
    const match = regex.exec(uri);

    if (match) {
      const path1 = match[1];
      const path2 = match[2];

      if (path1 === "packages" && path2 != null) {
        this.showPanel(path2, {
          uri: uri,
          pack: { name: path2 },
          back: lumine.packages.getLoadedPackage(path2) ? "Packages" : null,
        });
      } else if (path1 === "updates") {
        // Backward-compatible alias for the Update panel.
        this.showPanel("Update", { uri });
      } else {
        const panelName = path1[0].toUpperCase() + path1.slice(1);
        this.showPanel(panelName, { uri });
      }
    }
  }

  openSetting(path) {
    const saving = recentSettings
      .add(path)
      .catch((error) =>
        lumine.notifications.addError("Unable to save recent settings", { detail: error.message }),
      );

    const namespace = path.split(".")[0];
    let panelName;
    let options = { uri: `lumine://config/${namespace}` };

    if (path === "core.themes") {
      panelName = "Themes";
      options.uri = "lumine://config/themes";
    } else if (path === "core.disabledPackages") {
      panelName = "Packages";
      options.uri = "lumine://config/packages";
    } else if (path === "core.uriHandlerRegistration") {
      panelName = "URI Handling";
      options.uri = "lumine://config/uri-handling";
    } else if (namespace === "core") {
      panelName = "Core";
      options.uri = "lumine://config/core";
    } else if (namespace === "editor") {
      panelName = "Editor";
      options.uri = "lumine://config/editor";
    } else if (namespace === "git") {
      panelName = "Git";
      options.uri = "lumine://config/git";
    } else {
      panelName = namespace;
      options = {
        uri: `lumine://config/packages/${namespace}`,
        pack: { name: namespace },
        back: "Search",
      };
    }

    this.showPanel(panelName, options);
    process.nextTick(() => this.revealSetting(path));
    return saving;
  }

  revealSetting(path) {
    const panel = this.activePanel && this.panelsByName[this.activePanel.name];
    if (!panel || !panel.element) return false;

    const settingElement = Array.from(panel.element.querySelectorAll("[data-setting-key]")).find(
      (element) => element.dataset.settingKey === path,
    );
    const inputElement = Array.from(panel.element.querySelectorAll("[id]")).find(
      (element) => element.id === path,
    );
    const target = settingElement || inputElement;
    if (!target) return false;

    const filtered = target.closest(".modified-only");
    if (filtered && !target.querySelector(".scope-override-toggle:checked")) {
      scopeContext.setModifiedOnly(false);
    }

    let collapsedParent = target.closest(".sub-section.collapsed");
    while (collapsedParent) {
      collapsedParent.classList.remove("collapsed");
      collapsedParent = collapsedParent.parentElement.closest(".sub-section.collapsed");
    }

    if (this.revealedSettingElement) {
      this.revealedSettingElement.classList.remove("search-settings-match");
    }
    clearTimeout(this.revealSettingTimeout);
    this.revealedSettingElement = target;
    target.classList.add("search-settings-match");
    target.scrollIntoView({ block: "center" });

    const focusTarget =
      target.querySelector(
        "input, select, lumine-text-editor, button, [tabindex]:not([tabindex='-1'])",
      ) || inputElement;
    if (focusTarget) focusTarget.focus();

    this.revealSettingTimeout = setTimeout(() => {
      target.classList.remove("search-settings-match");
      if (this.revealedSettingElement === target) this.revealedSettingElement = null;
    }, 1200);
    return true;
  }

  // Renders a table of contents in the sidebar (used by the package detail view
  // for its sections and the current README's headers). Entries are
  // { label, level, onClick, icon? }.
  showTableOfContents(entries) {
    const container = this.refs.tableOfContents;
    if (!container) return;
    container.innerHTML = "";
    if (!entries || !entries.length) {
      container.classList.add("hidden");
      return;
    }

    const list = document.createElement("ul");
    // Reuse the sidebar nav styling (like the panels menu).
    list.className = "config-toc-list nav nav-pills nav-stacked";
    for (const entry of entries) {
      const item = document.createElement("li");
      item.className = `config-toc-item config-toc-level-${entry.level}`;
      const link = document.createElement("a");
      if (entry.icon) link.classList.add("icon", entry.icon);
      link.textContent = entry.label;
      link.title = entry.label;
      link.addEventListener("click", (event) => {
        event.preventDefault();
        entry.onClick();
      });
      item.appendChild(link);
      list.appendChild(item);
    }
    container.appendChild(list);
    container.classList.remove("hidden");
  }

  clearTableOfContents() {
    const container = this.refs.tableOfContents;
    if (!container) return;
    container.innerHTML = "";
    container.classList.add("hidden");
  }

  appendPanel(panel, options) {
    // A new panel owns the sidebar TOC; the detail view republishes on show().
    this.clearTableOfContents();
    for (const child of this.refs.panels.children) {
      if (child !== panel.element && child.style.display !== "none") child.style.display = "none";
    }

    if (!this.refs.panels.contains(panel.element)) {
      // Cards and setting rows own their hover styles. Toggling hover on the
      // whole panel during a scroll would restyle every installed package.
      panel.element.dataset.scrollHoverScope = "local";
      // Connect a newly built subtree while it is hidden. Custom elements can
      // otherwise force layout as each one connects, all inside the sidebar's
      // click handler. `show()` restores the panel before the next paint.
      panel.element.style.display = "none";
      this.refs.panels.appendChild(panel.element);
    }

    if (panel.beforeShow) {
      panel.beforeShow(options);
    }
    panel.show();
    panel.focus();
  }

  setActivePanel(name, options = {}) {
    this.activePanel = { name, options };

    const panel = this.panelsByName[name];
    if (panel && panel.scrollPosition) {
      panel.element.scrollTop = panel.scrollPosition;
      delete panel.scrollPosition;
    }
  }

  removePanel(name) {
    const panel = this.panelsByName[name];
    if (panel) {
      panel.destroy();
      delete this.panelsByName[name];
    }
  }

  getTitle() {
    return "Settings";
  }

  getIconName() {
    return "tools";
  }

  getURI() {
    return this.uri;
  }

  onDidChangeURI(callback) {
    return this.destroyed ? new Disposable() : this.emitter.on("did-change-uri", callback);
  }

  isEqual(other) {
    return other instanceof SettingsView;
  }
};
