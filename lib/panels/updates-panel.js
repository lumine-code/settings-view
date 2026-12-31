const { CompositeDisposable } = require("lumine");
const etch = require("@lumine-code/etch");
const { dom } = etch;
const { isDeepStrictEqual } = require("node:util");
const PanelRefresh = require("../controls/panel-refresh");

const PackageCard = require("../packages/package-card");
const notifyPackageError = require("../notify-error");
const { loadingDelay } = require("../utils");

// Lists the installed Git packages that have a newer version available (from
// their install receipts, not the catalog). This is its own panel rather than a
// filter on the Install tab.
module.exports = class UpdatesPanel {
  constructor(settingsView, packageManager) {
    etch.initialize(this);
    this.settingsView = settingsView;
    this.packageManager = packageManager;
    this.packageCards = [];
    this.destroyed = false;

    this.refresh = new PanelRefresh(this.element, () => {
      const current = this.pendingUpdates;
      this.pendingUpdates = null;
      this.displayUpdates(current);
    });
    this.subscriptions = new CompositeDisposable(this.refresh);
    this.subscriptions.add(
      this.packageManager.onDidChangeAvailableUpdates((packs) => this.publishUpdates(packs)),
    );

    this.subscriptions.add(lumine.scrollbars.bindNavigation(this.element, { wheel: true }));

    this.loadPromise = this.loadUpdates();
  }

  render() {
    return dom(
      "div",
      { className: "panels-item", tabIndex: "-1", dataset: { scrollbarKind: "panel" } },
      dom(
        "h1",
        { className: "panel-title icon icon-cloud-download" },
        dom("span", null, "Available Updates"),
      ),
      dom(
        "section",
        { className: "section" },
        dom(
          "div",
          { className: "section-container" },
          dom(
            "div",
            { className: "package-list-actions" },
            dom(
              "button",
              {
                type: "button",
                className: "btn icon icon-sync native-key-bindings",
                onclick: () => this.loadUpdates(),
              },
              "Check for updates",
            ),
            dom("span", {
              ref: "updateCount",
              className: "section-heading-count badge badge-flexible",
            }),
          ),
          dom("div", {
            ref: "updatesContainer",
            className: "container package-container",
            attributes: { "data-scrollbar": "none" },
          }),
          dom("div", {
            ref: "statusMessage",
            className: "alert alert-info",
            style: { display: "none" },
          }),
          dom(
            "div",
            {
              ref: "loadingMessage",
              className: "alert alert-info icon icon-hourglass",
              style: { display: "none" },
            },
            "Checking installed packages for updates…",
          ),
        ),
      ),
    );
  }

  async loadUpdates() {
    if (this.destroyed || this.loading) return;
    this.refs.updatesContainer.inert = true;
    const request = (this.loading = setTimeout(() => {
      this.refs.statusMessage.style.display = "none";
      this.refs.loadingMessage.style.display = "";
    }, loadingDelay));

    try {
      const packs = await this.packageManager.getGitPackageUpdates();
      // The manager usually publishes through the subscription first.
      if (this.loading === request) this.publishUpdates(packs);
    } catch (error) {
      if (this.loading !== request) return;
      this.stopLoading();
      notifyPackageError(this.packageManager, error, "Failed to check for package updates.");
    }
  }

  stopLoading() {
    clearTimeout(this.loading);
    this.loading = null;
    this.refs.loadingMessage.style.display = "none";
    this.refs.statusMessage.style.display = this.refs.statusMessage.textContent ? "" : "none";
    this.refs.updatesContainer.inert = false;
  }

  publishUpdates(packs) {
    if (this.destroyed) return;
    this.pendingUpdates = packs;
    this.refresh.request();
    if (this.pendingUpdates && this.loading) this.stopLoading();
  }

  displayUpdates(packs) {
    if (this.destroyed) return;
    if (isDeepStrictEqual(this.publishedUpdates, packs)) {
      if (this.loading) this.stopLoading();
      return;
    }
    const previous = this.packageCards;
    const snapshot = packs.map((pack) => ({ ...pack }));
    const cards = [];
    const fragment = document.createDocumentFragment();
    try {
      for (const pack of packs) {
        const card = new PackageCard({ ...pack }, this.settingsView, this.packageManager, {
          back: "Update",
        });
        cards.push(card);
        if (this.destroyed || previous !== this.packageCards) return;
        const row = document.createElement("div");
        row.classList.add("row");
        row.appendChild(card.element);
        fragment.appendChild(row);
      }
      this.refs.updatesContainer.replaceChildren(fragment);
      this.packageCards = cards;
      this.publishedUpdates = snapshot;
    } finally {
      if (this.packageCards !== cards) for (const card of cards) card.destroy();
    }
    this.refs.updateCount.textContent = String(packs.length);
    this.refs.statusMessage.textContent = packs.length
      ? ""
      : "All installed packages are up to date.";
    this.stopLoading();
    for (const card of previous) card.destroy();
  }

  clearCards() {
    this.publishedUpdates = this.pendingUpdates = null;
    this.refresh.cancel();
    while (this.packageCards.length) this.packageCards.pop().destroy();
    this.refs.updatesContainer.innerHTML = "";
  }

  focus() {
    this.element.focus();
  }

  show() {
    this.element.style.display = "";
    this.refresh.flush();
  }

  update() {}

  destroy() {
    if (this.destroyed) return this.destruction;
    this.destroyed = true;
    this.stopLoading();
    this.subscriptions.dispose();
    this.clearCards();
    return (this.destruction = etch.destroy(this));
  }
};
