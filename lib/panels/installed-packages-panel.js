const etch = require("@lumine-code/etch");
const { dom } = etch;
const { Disposable } = require("lumine");
const InventoryPanel = require("./inventory-panel");
const PanelRefresh = require("../controls/panel-refresh");
const { packageOrigin } = require("../utils");

module.exports = class InstalledPackagesPanel extends InventoryPanel {
  constructor(settingsView, packageManager) {
    super(settingsView, packageManager);
    const reloadSoon = () => {
      clearTimeout(this.loadPackagesTimeout);
      this.loadPackagesTimeout = setTimeout(() => {
        this.loadPackagesTimeout = null;
        this.loadPackages();
      }, InstalledPackagesPanel.loadPackagesDelay());
    };
    // Rebuild the list when a package is installed or updated.
    this.disposables.add(this.packageManager.on("package-updated package-installed", reloadSoon));
    this.availableUpdates = this.packageManager.getAvailableUpdates();
    this.updatesRefresh = new PanelRefresh(this.element, () => {
      this.cardRefresh.flush();
      this.displayPackageUpdates(this.availableUpdates);
    });
    this.disposables.add(
      new Disposable(() => this.packageLoad?.abort()),
      this.updatesRefresh,
      this.packageManager.onDidChangeAvailableUpdates((updates) => {
        this.availableUpdates = updates;
        this.updatesRefresh.request();
      }),
    );

    // An uninstall usually leaves its card in place, flipped to the
    // not-installed state, which reads better than the whole list flickering —
    // but not when more than one directory provides the package's name. The
    // copy that was removed has no not-installed state to fall back to (an
    // entry is a directory, and that directory is gone), and removing the copy
    // that loaded hands the name to another entry, which has to stop rendering
    // as shadowed. Neither can be done to a card in place.
    this.disposables.add(
      this.packageManager.on("package-uninstalled theme-uninstalled", ({ pack }) => {
        if (!pack || !this.packages) return;
        if (pack.isShadowed || this.countCopies(pack.name) > 1) reloadSoon();
      }),
    );

    this.loadPackages();
  }

  render() {
    return dom(
      "div",
      {
        className: "panels-item installed-packages-panel",
        tabIndex: "-1",
        dataset: { scrollbarKind: "panel" },
      },
      dom("h1", { className: "panel-title icon icon-package" }, dom("span", null, "Packages")),
      dom("section", { className: "section" }, this.renderInventory()),
    );
  }

  countCopies(name) {
    return this.packages.filter((pack) => pack.name === name).length;
  }

  show() {
    super.show();
    this.updatesRefresh.flush();
  }

  loadPackages() {
    if (this.destroyed) return;
    this.startLoading();
    const previous = this.packageLoad;
    const { signal } = (this.packageLoad = new AbortController());
    previous?.abort();
    const isCurrent = () => !this.destroyed && !signal.aborted;
    if (!isCurrent()) return;
    const reportError = (error) => {
      if (isCurrent()) console.error(error.message, error.stack);
    };
    this.packageManager
      .getOutdated()
      .then((packages) => {
        if (!isCurrent()) return;
        this.availableUpdates = packages;
        this.updatesRefresh.request();
      })
      .catch(reportError);

    return this.packageManager
      .getInstalled({ inspectPackageLinks: true, signal })
      .then((packages) => {
        if (!isCurrent()) return;
        this.publish(packages);
        this.updatesRefresh.request();
      })
      .catch((error) => {
        if (isCurrent()) this.stopLoading();
        reportError(error);
      });
  }

  displayPackageUpdates(updates) {
    if (!this.packages) return;
    const updatesByOrigin = new Map();
    for (const update of updates || []) {
      const originKey = packageOrigin(update);
      if (originKey && !updatesByOrigin.has(originKey)) updatesByOrigin.set(originKey, update);
    }
    for (const packageCard of this.itemViews.getViews()) {
      // A shadowed copy does not own its name, so an update found for that
      // name belongs to the copy that loads, not to this one.
      if (packageCard.pack.isShadowed) continue;
      const update = updatesByOrigin.size && updatesByOrigin.get(packageOrigin(packageCard.pack));
      if (update) packageCard.displayAvailableUpdate(update);
      else packageCard.clearAvailableUpdate();
    }
  }
};
