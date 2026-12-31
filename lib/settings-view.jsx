/** @jsx etch.dom */
const path = require("path");
const etch = require("@lumine-code/etch");
const { CompositeDisposable, Disposable, Emitter } = require("lumine");

const trackChapters = require("./controls/chapter-navigation");
const PanelRefresh = require("./controls/panel-refresh");
const { panels, byId, routes, destination } = require("./navigation");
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
    this.deferredPanel =
      activePanel?.name === "URI Handling"
        ? {
            name: "System",
            options: { ...activePanel.options, uri: "lumine://config/uri-handling" },
          }
        : activePanel;
    this.destroyed = false;
    this.panelsByName = Object.create(null);
    this.panelCreateCallbacks = Object.create(null);

    etch.initialize(this);
    this.emitter = new Emitter();
    this.disposables = new CompositeDisposable(this.emitter);
    // Keep the retained root out of focus navigation. The pane delegates
    // focus to a control inside the current section when revealing the tab.
    this.element.focus = () => this.focusActivePanel();
    this.disposables.add(new Disposable(() => delete this.element.focus));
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

    // Renderer events can reach several paints before Node's next tick.
    // Keep the opener's synchronous panel selection ahead of construction.
    const previousFocus = this.element.ownerDocument.activeElement;
    queueMicrotask(() => this.initializePanels(previousFocus));
  }

  update() {}

  destroy() {
    // Package deactivation and pane teardown can both destroy the same view.
    // Etch handles repeated DOM cleanup, but our panels must be disposed once.
    if (this.destroyed) return etch.destroy(this);
    this.destroyed = true;
    this.releaseNavigation();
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
      <div
        className="settings-view pane-item"
        dataset={{ scrollbarKind: "panel", retainPaneLayout: "" }}
      >
        <div className="settings-navigation" ref="navigation">
          <div
            className="config-shortcuts"
            ref="shortcuts"
            attributes={{ role: "group", "aria-label": "Settings shortcuts" }}
          >
            <button
              type="button"
              ref="searchShortcut"
              className="icon icon-search"
              attributes={{ "aria-label": "Search Settings" }}
              onclick={() => {
                this.showPanel("Search");
                this.panelsByName.Search.element.scrollTop = 0;
              }}
            />
            <button
              type="button"
              className="icon icon-file-code"
              attributes={{ "aria-label": "Open Config File" }}
              onclick={() => this.openConfigurationFile("application:open-your-config")}
            />
            <button
              type="button"
              className="icon icon-terminal"
              attributes={{ "aria-label": "Open Init Script" }}
              onclick={() => this.openConfigurationFile("application:open-your-init-script")}
            />
            <button
              type="button"
              className="icon icon-file-directory"
              attributes={{ "aria-label": "Open Config Folder in New Window" }}
              onclick={() =>
                lumine.application.openWindow({ pathsToOpen: [lumine.getConfigDirPath()] })
              }
            />
          </div>
          <div className="config-back-row hidden" ref="backRow">
            <button
              type="button"
              className="config-back"
              ref="back"
              onclick={() => this.showPanel(this.detailOwner.backPanel)}
            >
              <svg width="26" height="20" viewBox="0 0 26 20" aria-hidden="true">
                <path
                  d="M23 10H3 M10 3L3 10L10 17"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
          <div className="settings-heading-row" ref="heading">
            <div className="settings-path">
              <h1 className="settings-category" ref="panelTitle">
                <span className="settings-category-label" ref="titleText" />
              </h1>
              <span className="icon-chevron-right" attributes={{ "aria-hidden": "true" }} />
              <span className="settings-chapter-name" ref="chapterName" />
            </div>
          </div>
        </div>
        <div className="config-menu" ref="sidebar">
          <ul
            className="panels-menu nav nav-pills nav-stacked"
            attributes={{ "data-scroll-wheel": "" }}
            ref="panelMenu"
          />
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

  openConfigurationFile(command) {
    lumine.commands.dispatch(lumine.views.getView(lumine.workspace), command);
  }

  initializePanels(previousFocus = this.element.ownerDocument.activeElement) {
    if (this.destroyed || this.panelsInitialized) return;
    this.panelsInitialized = true;
    this.initializing = true;
    try {
      this.createPanels();
    } finally {
      this.initializing = false;
    }

    // A later click in another pane wins over the deferred initialization.
    const { activeElement, body } = this.element.ownerDocument;
    if (
      this.element.isConnected &&
      (activeElement === previousFocus ||
        activeElement === body ||
        activeElement === this.element.closest("lumine-pane"))
    )
      this.focusActivePanel();
  }

  createPanels() {
    const clickHandler = (event) => {
      const target = event.target.closest(".panels-menu li a");
      if (target) {
        event.preventDefault();
        event.stopPropagation();
        this.showPanel(target.closest("li").name);
      }
    };
    this.element.addEventListener("click", clickHandler);
    this.disposables.add(
      new Disposable(() => this.element.removeEventListener("click", clickHandler)),
    );

    for (const panel of panels) {
      if (panel.enabled && !panel.enabled()) continue;
      if (panel.id === "Search") this.addPanel(panel.id, () => panel.create(this));
      else this.addCorePanel(panel.id, panel.icon, () => panel.create(this));
    }

    this.refs.searchShortcut.hidden = !(
      this.panelCreateCallbacks.Search || this.panelsByName.Search
    );
    this.disposables.add(
      lumine.tooltips.add(this.refs.chapterName, {
        title: () =>
          this.refs.chapterName.classList.contains("is-shortened")
            ? this.refs.chapterName.getAttribute("aria-label")
            : "",
        html: false,
      }),
      lumine.tooltips.add(this.refs.back, {
        title: () => this.refs.back.getAttribute("aria-label"),
      }),
    );
    for (const button of this.refs.shortcuts.querySelectorAll("button:not([hidden])")) {
      this.disposables.add(
        lumine.tooltips.add(button, {
          title: button.getAttribute("aria-label"),
        }),
      );
    }

    this.showDeferredPanel();

    if (!this.activePanel) {
      // Default to the Search panel when it is available, otherwise Core.
      this.showPanel(this.panelCreateCallbacks["Search"] ? "Search" : "Core");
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
    a.textContent = byId.get(name)?.label ?? name;
    a.href = "lumine://config/" + name.toLowerCase();
    panelMenuItem.appendChild(a);

    this.refs.panelMenu.appendChild(panelMenuItem);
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
    if (name === "Search") this.refs.searchShortcut.setAttribute("aria-current", "page");
    else this.refs.searchShortcut.removeAttribute("aria-current");
    const previouslyActivePanel = this.refs.sidebar.querySelector(".active");
    if (previouslyActivePanel) {
      previouslyActivePanel.firstElementChild?.removeAttribute("aria-current");
      previouslyActivePanel.classList.remove("active");
    }

    const newActivePanel = Array.from(this.refs.sidebar.querySelectorAll("[name]")).find(
      (element) => element.getAttribute("name") === name,
    );
    if (newActivePanel) {
      newActivePanel.classList.add("active");
      newActivePanel.firstElementChild?.setAttribute("aria-current", "page");
    }
  }

  focusActivePanel() {
    if (this.destroyed || this.initializing || PanelRefresh.hidden(this.element)) return;
    // Delegate to the panel rather than focusing its element: a panel that owns
    // a search or filter editor puts focus there, and focusing the scroll
    // container here would take it straight back off again. Every panel defines
    // `focus()`, and the ones without an input focus their own element.
    const panel = this.activePanel && this.panelsByName[this.activePanel.name];
    if (panel?.element.contains(this.element.ownerDocument.activeElement)) return;
    if (panel && panel.element.offsetWidth > 0) {
      // This is a focus restore, not a navigation, and the input a panel focuses
      // sits at its top: without this the browser would scroll it into view and
      // throw away where the user was reading.
      const scrollTop = panel.scrollPosition ?? panel.element.scrollTop;
      const scrollLeft = panel.element.scrollLeft;
      panel.focus();
      if (
        this.destroyed ||
        PanelRefresh.hidden(this.element) ||
        panel !== this.panelsByName[this.activePanel?.name]
      )
        return;
      panel.element.scrollTop = scrollTop;
      if (panel.element.scrollLeft !== scrollLeft) panel.element.scrollLeft = scrollLeft;
      delete panel.scrollPosition;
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
    if (this.destroyed) return;
    if (name === "URI Handling") {
      name = "System";
      options = { ...options, uri: "lumine://config/uri-handling" };
    }
    const previous = this.activePanel && this.panelsByName[this.activePanel.name];
    if (previous && !previous.beforeShow && name === this.activePanel.name) {
      // Reparenting the live scope selector blurs its input and can commit
      // a partially typed selector when selecting this same section again.
      this.deferredPanel = null;
      this.setActivePanel(name, options);
      this.focusActivePanel();
      if (name === "System" && options?.uri?.includes("/uri-handling")) previous.revealURI?.();
      return;
    }
    if (previous && !PanelRefresh.hidden(this.element)) {
      lumine.scrollbars.interrupt?.(previous.element);
      previous.scrollPosition = previous.element.scrollTop;
    }

    const panel = this.getOrCreatePanel(name, options);
    if (panel) {
      this.appendPanel(panel, options, name);
      if (!this.detailOwner) this.makePanelMenuActive(name);
      this.deferredPanel = null;
      this.setActivePanel(name, options);
      if (name === "System" && options?.uri?.includes("/uri-handling")) panel.revealURI?.();
    } else {
      this.deferredPanel = { name, options };
    }
  }

  showPanelForURI(uri) {
    const selector = scopeSelectorFromURI(uri);
    if (selector != null) scopeContext.set(selector);
    const regex = /config\/([a-z-]+)(?:\/([a-zA-Z0-9_-]+))?/i;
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
      } else {
        const name = routes.get(path1.toLowerCase());
        if (name) this.showPanel(name, { uri });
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
    const { panel, uri } = destination(path);
    const panelName = panel?.id ?? namespace;
    const options = panel ? { uri } : { uri, pack: { name: namespace }, back: "Search" };

    this.showPanel(panelName, options);
    const owner = this.activePanel;
    const focused = this.element.ownerDocument.activeElement;
    process.nextTick(() => {
      if (
        !this.destroyed &&
        owner === this.activePanel &&
        owner?.name === panelName &&
        !PanelRefresh.hidden(this.element) &&
        this.element.ownerDocument.activeElement === focused
      )
        this.revealSetting(path);
    });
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
    lumine.scrollbars.interrupt?.(panel.element);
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

  releaseNavigation() {
    this.sectionTracker?.dispose();
    this.sectionTracker = null;
    if (this.headerActions) {
      this.headerPlaceholder.replaceWith(this.headerActions);
      this.headerActions = this.headerPlaceholder = null;
    }
  }

  showNavigation(name, port) {
    const panel = byId.get(name);
    if (!panel) return;
    const { panelTitle, titleText, chapterName, heading } = this.refs;
    panelTitle.className = "settings-category icon icon-" + panel.icon;
    titleText.textContent =
      port.querySelector(":scope > .panel-title")?.textContent ?? panel.label ?? name;
    const actions = port.querySelector(
      ".settings-chapters > .settings-heading-row > .settings-scope-tools, .keybindings-actions",
    );
    if (actions) {
      this.headerActions = actions;
      this.headerPlaceholder = port.ownerDocument.createComment("panel actions");
      actions.replaceWith(this.headerPlaceholder);
      heading.appendChild(actions);
    }
    const sections = Array.from(
      port.querySelectorAll(".settings-chapter > .panel-title, .chapter > .panel-title"),
      (title) => ({ label: title.textContent, element: title.parentElement, title }),
    );
    if (sections.length) this.sectionTracker = trackChapters(port, chapterName, sections);
  }

  showTableOfContents(entries, detail) {
    if (this.destroyed || !detail || detail.element.parentElement !== this.refs.panels) return;
    const container = this.refs.tableOfContents;
    const { panelMenu, shortcuts } = this.refs;
    if (
      this.detailOwner === detail &&
      this.detailName === detail.pack.name &&
      this.detailEntries?.length === entries.length &&
      entries.every((item, i) => item.element === this.detailEntries[i].element)
    )
      return;
    this.detailOwner = detail;
    this.detailName = detail.pack.name;
    this.detailEntries = entries;
    const doc = container.ownerDocument;
    this.releaseNavigation();
    const { back, backRow, panelTitle, chapterName } = this.refs;
    backRow.classList.remove("hidden");
    const destination = byId.get(detail.backPanel)?.label ?? detail.backPanel;
    back.setAttribute("aria-label", "Back to " + destination);
    panelTitle.className = "settings-category icon icon-package";
    this.refs.titleText.textContent = detail.pack.name;
    const title = doc.createElement("div");
    title.className = "config-package-name";
    title.textContent = detail.pack.name;
    const list = doc.createElement("ul");
    list.className = "config-toc-list nav nav-pills nav-stacked";
    const overview = {
      key: "overview",
      label: "Overview",
      icon: "icon-package",
      element: detail.refs.overview,
      title: detail.refs.title,
    };
    const sections = [overview, ...entries];
    const links = new Map();
    for (const entry of sections) {
      const row = doc.createElement("li");
      const link = doc.createElement("a");
      link.className = "icon " + entry.icon;
      link.textContent = entry.label;
      link.href = "#" + entry.key;
      row.dataset.section = entry.key;
      link.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.sectionTracker.jump(entry);
      });
      row.appendChild(link);
      list.appendChild(row);
      links.set(entry, row);
    }
    container.replaceChildren(title, list);
    let active;
    this.sectionTracker = trackChapters(detail.element, chapterName, sections, {
      packageName: detail.pack.name,
      onSelect: (entry) => {
        const next = links.get(entry);
        if (next === active) return;
        active?.classList.remove("active");
        active?.firstElementChild.removeAttribute("aria-current");
        active = next;
        active.classList.add("active");
        active.firstElementChild.setAttribute("aria-current", "location");
      },
    });
    panelMenu.classList.add("hidden");
    shortcuts.classList.add("hidden");
    container.classList.remove("hidden");
  }

  clearTableOfContents(owner) {
    if (owner && this.detailOwner !== owner) return;
    this.releaseNavigation();
    this.detailOwner = this.detailEntries = null;
    this.refs.backRow.classList.add("hidden");
    this.refs.tableOfContents.replaceChildren();
    this.refs.tableOfContents.classList.add("hidden");
    this.refs.panelMenu.classList.remove("hidden");
    this.refs.shortcuts.classList.remove("hidden");
  }

  appendPanel(panel, options, name) {
    // A new panel owns the sidebar TOC; the detail view republishes on show().
    this.clearTableOfContents();
    for (const child of this.refs.panels.children) {
      if (child !== panel.element && child.style.display !== "none") child.style.display = "none";
    }

    if (!this.refs.panels.contains(panel.element)) {
      // Cards and setting rows own their hover styles. Toggling hover on the
      // whole panel during a scroll would restyle every installed package.
      panel.element.dataset.scrollHoverScope = "local";
      if (panel.element.classList.contains("panels-item")) {
        panel.element.dataset.scrollbarZIndex = "101";
      }
      // Connect a newly built subtree while it is hidden. Custom elements can
      // otherwise force layout as each one connects, all inside the sidebar's
      // click handler. `show()` restores the panel before the next paint.
      panel.element.style.display = "none";
      this.refs.panels.appendChild(panel.element);
    }

    if (panel.beforeShow) {
      panel.beforeShow(options);
    }
    this.showNavigation(name, panel.element);
    panel.show();
    if (!this.initializing && !PanelRefresh.hidden(this.element)) panel.focus();
  }

  setActivePanel(name, options = {}) {
    const previous = this.activePanel;
    this.activePanel = { name, options };

    const panel = this.panelsByName[name];
    if (panel && panel.scrollPosition != null && !PanelRefresh.hidden(this.element)) {
      panel.element.scrollTop = panel.scrollPosition;
      delete panel.scrollPosition;
    }
    // The workspace can satisfy an exact URI from its index without asking
    // the opener again. Keep that key aligned with sidebar navigation.
    let route = options.uri;
    if (!route && previous && previous.name !== name)
      route = byId.has(name) ? "lumine://config/" + name.toLowerCase() : "lumine://config";
    if (!route) return;
    const oldURI = this.uri;
    this.uri =
      scopeContext.get() && !scopeSelectorFromURI(route)
        ? uriWithScope(route, scopeContext.get())
        : route;
    if (oldURI !== this.uri) this.emitter.emit("did-change-uri", { oldURI, newURI: this.uri });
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
