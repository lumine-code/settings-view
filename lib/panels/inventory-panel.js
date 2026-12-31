const etch = require("@lumine-code/etch");
const { dom } = etch;
const { CompositeDisposable, TextEditor } = require("lumine");
const List = require("../controls/list");
const ListView = require("../controls/list-view");
const PanelRefresh = require("../controls/panel-refresh");
const PackageCard = require("../packages/package-card");
const readInput = require("../settings/read-input");
const {
  inventoryLinkTarget,
  loadingDelay,
  ownerFromRepository,
  packageComparatorAscending,
  packageEntryKey,
} = require("../utils");

const sources = { all: "All", installed: "Installed", bundled: "Bundled", dev: "Development" };

module.exports = class InventoryPanel {
  static loadPackagesDelay() {
    return 300;
  }

  constructor(settingsView, packageManager, themes = false) {
    this.settingsView = settingsView;
    this.packageManager = packageManager;
    this.themes = themes;
    this.kind = themes ? "themes" : "packages";
    this.source = "all";
    this.destroyed = false;
    etch.initialize(this);
    this.items = new List(packageEntryKey);
    this.itemViews = new ListView(this.items, this.refs.cards, (pack) =>
      this.createPackageCard(pack),
    );
    this.filterRefresh = new PanelRefresh(this.element, () => this.matchPackages());
    this.cardRefresh = new PanelRefresh(this.element, () => {
      this.items.setItems(this.packages);
      this.filterRefresh.request();
    });
    this.disposables = new CompositeDisposable(
      this.filterRefresh,
      this.cardRefresh,
      lumine.scrollbars.bindNavigation(this.element, { wheel: true }),
      this.refs.filterEditor.onDidStopChanging(() => this.filterRefresh.request()),
    );
  }

  renderInventory() {
    return dom(
      "div",
      { className: "section-container inventory" },
      dom(
        "div",
        { className: "package-list-actions" },
        dom(
          "div",
          { className: "editor-container" },
          dom(TextEditor, {
            ref: "filterEditor",
            mini: true,
            placeholderText: "Filter " + this.kind + " by name",
          }),
        ),
        dom(
          "span",
          {
            ref: "totalPackages",
            className: "section-heading-count badge badge-flexible",
            role: "status",
          },
          "…",
        ),
        dom("button", {
          type: "button",
          className: "icon-sync section-heading-refresh native-key-bindings",
          attributes: { "aria-label": "Refresh installed " + this.kind },
          title: "Refresh list",
          onclick: () => this.loadPackages(),
        }),
      ),
      dom(
        "div",
        {
          ref: "sources",
          className: "btn-group inventory-sources",
          role: "group",
          attributes: { "aria-label": "Filter by source" },
        },
        Object.entries(sources).map(([id, label]) =>
          dom(
            "button",
            {
              type: "button",
              className: id === "all" ? "btn selected" : "btn",
              dataset: { source: id },
              attributes: { "aria-pressed": id === "all" ? "true" : "false" },
              onclick: () => this.selectSource(id),
            },
            label,
          ),
        ),
      ),
      dom(
        "div",
        {
          ref: "installedLoadingArea",
          className: "alert alert-info loading-area icon icon-hourglass",
          style: { display: "none" },
        },
        "Loading ",
        this.kind,
        "…",
      ),
      dom("div", { ref: "empty", className: "text-subtle inventory-empty", hidden: true }),
      dom("div", {
        ref: "cards",
        className: "container package-container",
        attributes: { "data-scrollbar": "none" },
      }),
    );
  }

  selectSource(source) {
    this.source = source;
    for (const button of this.refs.sources.children) {
      const current = button.dataset.source === source;
      button.classList.toggle("selected", current);
      button.setAttribute("aria-pressed", String(current));
    }
    this.matchPackages();
  }

  inventory(packages) {
    const rows = [];
    for (const [tier, items] of [
      ["installed", packages.user.concat(packages.git ?? [])],
      ["bundled", packages.core],
      ["dev", packages.dev],
    ]) {
      for (const pack of items) {
        const theme = Boolean(pack.theme || (Array.isArray(pack.themes) && pack.themes.length));
        if (theme !== this.themes) continue;
        rows.push({ ...pack, tier, owner: ownerFromRepository(pack.repository) });
      }
    }
    return rows.sort(packageComparatorAscending);
  }

  publish(packages) {
    this.packages = this.inventory(packages);
    this.stopLoading();
    this.filterRefresh.cancel();
    this.cardRefresh.request();
  }

  createPackageCard(pack) {
    const { [inventoryLinkTarget]: linkTarget, ...record } = pack;
    return new PackageCard(record, this.settingsView, this.packageManager, {
      linkTarget,
      back: this.themes ? "Themes" : "Packages",
      sourceLabel: sources[pack.tier],
    });
  }

  matchPackages() {
    const query = readInput(this.refs.filterEditor);
    if (query === null) {
      for (const card of this.element.querySelectorAll(".package-card"))
        card.classList.add("hidden");
      this.refs.totalPackages.textContent = "Unavailable";
      if (this.refs.empty) this.refs.empty.hidden = true;
      return;
    }
    this.filterPackageListByText(query);
  }

  filterPackageListByText(text) {
    if (!this.packages) return;
    const count = this.itemViews.setFilter(
      (pack) =>
        (this.source === "all" || pack.tier === this.source) &&
        (!text || lumine.tools.fuzzyMatcher.score(`${pack.name} ${pack.owner ?? ""}`, text) > 0),
    );
    const total = this.items.getItems().length;
    this.refs.totalPackages.textContent =
      text || this.source !== "all" ? count + "/" + total : String(total);
    this.refs.empty.hidden = count !== 0;
    this.refs.empty.textContent = total
      ? "No matching " + this.kind + "."
      : "No " + this.kind + " installed.";
  }

  startLoading() {
    if (this.packages || this.loadingTimer != null) return;
    this.loadingTimer = setTimeout(() => {
      this.refs.installedLoadingArea.style.display = "";
    }, loadingDelay);
  }

  stopLoading() {
    if (this.loadingTimer == null) return;
    clearTimeout(this.loadingTimer);
    this.loadingTimer = null;
    if (this.packages) this.refs.installedLoadingArea.remove();
    else this.refs.installedLoadingArea.style.display = "none";
  }

  update() {}
  show() {
    this.element.style.display = "";
    this.cardRefresh.flush();
    this.filterRefresh.flush();
  }
  focus() {
    this.refs.filterEditor.element.focus({ preventScroll: true });
  }
  destroy() {
    if (this.destroyed) return this.destruction;
    this.destroyed = true;
    this.stopLoading();
    clearTimeout(this.loadPackagesTimeout);
    this.disposables.dispose();
    this.itemViews.destroy();
    return (this.destruction = etch.destroy(this));
  }
};
