/** @jsx etch.dom */
const { CompositeDisposable } = require("lumine");
const etch = require("@lumine-code/etch");

const PackageCard = require("./package-card");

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

    this.subscriptions = new CompositeDisposable();
    this.subscriptions.add(
      this.packageManager.onDidChangeAvailableUpdates((packs) => {
        if (!this.loading) this.displayUpdates(packs);
      }),
    );

    this.subscriptions.add(lumine.scrollbars.bindNavigation(this.element, { wheel: true }));

    this.loadPromise = this.loadUpdates();
  }

  render() {
    return (
      <div className="panels-item" tabIndex="-1">
        <section className="section">
          <div className="section-container">
            <div className="section-heading icon icon-cloud-download">
              Available Updates
              <span ref="updateCount" className="section-heading-count badge badge-flexible">
                …
              </span>
              <button
                type="button"
                className="icon-sync section-heading-refresh native-key-bindings"
                aria-label="Check for updates"
                title="Check for updates"
                onclick={() => this.loadUpdates()}
              />
            </div>
            <div ref="updatesContainer" className="container package-container" />
            <div ref="statusMessage" className="alert alert-info icon icon-hourglass">
              Checking installed packages for updates…
            </div>
          </div>
        </section>
      </div>
    );
  }

  async loadUpdates() {
    if (this.destroyed || this.loading) return;
    this.loading = true;
    this.clearCards();
    this.refs.updateCount.textContent = "…";
    this.refs.statusMessage.textContent = "Checking installed packages for updates…";
    this.refs.statusMessage.style.display = "";

    try {
      const packs = await this.packageManager.getGitPackageUpdates();
      this.displayUpdates(packs);
    } finally {
      this.loading = false;
    }
  }

  displayUpdates(packs) {
    if (this.destroyed) return;
    this.clearCards();
    for (const pack of packs) {
      const card = new PackageCard(pack, this.settingsView, this.packageManager, {
        back: "Update",
      });
      this.packageCards.push(card);
      const row = document.createElement("div");
      row.classList.add("row");
      row.appendChild(card.element);
      this.refs.updatesContainer.appendChild(row);
    }
    this.refs.updateCount.textContent = String(packs.length);
    this.refs.statusMessage.textContent = packs.length
      ? ""
      : "All installed packages are up to date.";
    this.refs.statusMessage.style.display = packs.length ? "none" : "";
  }

  clearCards() {
    while (this.packageCards.length) this.packageCards.pop().destroy();
    this.refs.updatesContainer.innerHTML = "";
  }

  focus() {
    this.element.focus();
  }

  show() {
    this.element.style.display = "";
  }

  update() {}

  destroy() {
    if (this.destroyed) return this.destruction;
    this.destroyed = true;
    this.subscriptions.dispose();
    this.clearCards();
    return (this.destruction = etch.destroy(this));
  }
};
