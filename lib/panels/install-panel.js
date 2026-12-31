const readInput = require("../settings/read-input");
const path = require("path");
const etch = require("@lumine-code/etch");
const { dom } = etch;
const gitHubUrlInfo = require("../catalog/github-url-info");
const PanelRefresh = require("../controls/panel-refresh");

const installation = require("../catalog/installation-tools");
const { cloneUrlForRepository, parsePackageSource } = installation.source;

const { CompositeDisposable, Disposable, TextEditor } = require("lumine");

const PackageCard = require("../packages/package-card");
const notifyPackageError = require("../notify-error");
const { loadingDelay, openExternal, packageOrigin } = require("../utils");
const { normalizeCatalogSource } = require("../catalog/package-catalog-client");

const PackageNameRegex = /config\/install\/(?:package|theme):([a-z0-9-_]+)/i;

module.exports = class InstallPanel {
  constructor(settingsView, packageManager) {
    this.destroyed = false;
    this.settingsView = settingsView;
    this.packageManager = packageManager;
    this.disposables = new CompositeDisposable();
    this.sourceDisposables = new CompositeDisposable();
    this.catalogClient = this.packageManager.getCatalogClient();
    this.catalogPackages = [];
    this.catalogPackageCards = [];
    this.browsePackageCards = [];
    this.catalogFetched = false;
    this.sourceEditors = [];
    this.filterType = "all";
    this.page = 1;
    this.pageSize = 50;
    this.searchPackages = [];
    this.catalogURL = "https://github.com";

    etch.initialize(this);

    this.refs.searchMessage.style.display = "none";

    this.refs.searchEditor.setPlaceholderText("Search packages or enter owner/repo");
    this.refs.catalogEditor.setPlaceholderText("owner/catalog or index.json URL");

    this.disposables.add(lumine.tooltips.add(this.refs.addCatalogButton, { title: "Add catalog" }));
    // Install failures are surfaced as notifications centrally (see SettingsView).
    // Catalog fetch failures below are panel-local; those still raise their own
    // notifications, tracked here so a re-run can dismiss a stale one.
    this.catalogFetchNotifications = [];
    this.disposables.add(
      this.packageManager.on("package-installed theme-installed", ({ pack }) => {
        const gitUrlInfo =
          this.currentGitPackageCard &&
          this.currentGitPackageCard.pack &&
          this.currentGitPackageCard.pack.gitUrlInfo
            ? this.currentGitPackageCard.pack.gitUrlInfo
            : null;

        const sourceMatches =
          this.currentGitPackageCard &&
          this.currentGitPackageCard.pack &&
          (this.currentGitPackageCard.pack.name ===
            (pack.apmInstallSource && pack.apmInstallSource.source) ||
            this.currentGitPackageCard.pack.repository ===
              (pack.apmInstallSource && pack.apmInstallSource.repository));
        if ((gitUrlInfo && gitUrlInfo === pack.gitUrlInfo) || sourceMatches) {
          this.updateGitPackageCard(pack);
        }
      }),
    );
    // Debounce the search so it runs shortly after the user stops typing rather
    // than on every keystroke.
    this.searchRefresh = new PanelRefresh(this.element, () => this.performSearch());
    this.disposables.add(
      this.searchRefresh,
      this.refs.searchEditor.getBuffer().onDidChange(() => {
        // An older repository lookup may finish during this debounce. Its
        // preview must no longer accept installation or replace the draft.
        const generation = (this.searchGeneration = (this.searchGeneration || 0) + 1);
        clearTimeout(this.searchTimer);
        this.searchRefresh.cancel();
        this.retireGitPackageCard();
        if (this.destroyed || generation !== this.searchGeneration) return;
        this.pendingQuery = true;
        this.setSearchPending(true);
        this.refs.browseContainer.inert = true;
        this.searchTimer = setTimeout(() => this.searchRefresh.request(), 700);
      }),
    );
    this.disposables.add(new Disposable(() => clearTimeout(this.searchTimer)));
    this.disposables.add(
      lumine.commands.add(this.refs.searchEditor.element, "core:confirm", () => {
        this.performSearch();
      }),
    );
    this.disposables.add(
      lumine.commands.add(this.refs.catalogEditor.element, "core:confirm", () => {
        this.didClickAddCatalog();
      }),
    );
    this.disposables.add(lumine.scrollbars.bindNavigation(this.element, { wheel: true }));
    this.disposables.add(
      lumine.config.onDidChange("settings-view.packageCatalogs", () => {
        this.renderCatalogSources();
        // Sources changed — re-fetch on the next search instead of reusing the
        // data fetched from the old source list.
        this.catalogFetched = false;
        this.catalogPackages = [];
        this.refs.browseContainer.inert = true;
        if (!this.currentGitPackageCard) this.setSearchPending(true);
        this.catalogPromise = this.loadCatalog({ cacheOnly: true });
      }),
    );
    this.renderCatalogSources();
    // Populated on first show (see beforeShow); until then nothing is loaded.
    this.catalogPromise = Promise.resolve({ schemaVersion: 1, packages: [] });
  }

  destroy() {
    if (this.destroyed) return this.destruction;
    this.destroyed = true;
    this.searchGeneration = (this.searchGeneration || 0) + 1;
    this.catalogGeneration = (this.catalogGeneration || 0) + 1;
    this.abandonCatalogLoad();
    this.retireGitPackageCard();
    this.clearSourceEditors();
    this.sourceDisposables.dispose();
    this.clearPackageCards(this.catalogPackageCards);
    this.clearPackageCards(this.browsePackageCards);
    if (this.catalogProgressTooltip) this.catalogProgressTooltip.dispose();
    this.disposables.dispose();
    return (this.destruction = etch.destroy(this));
  }

  update() {}

  focus() {
    this.refs.searchEditor.element.focus({ preventScroll: true });
  }

  show() {
    this.element.style.display = "";
    this.searchRefresh.flush();
  }

  render() {
    return dom(
      "div",
      { className: "panels-item", tabIndex: "-1", dataset: { scrollbarKind: "panel" } },
      dom(
        "section",
        { className: "chapter" },
        dom(
          "h1",
          { ref: "browseHeading", className: "panel-title icon icon-plus" },
          dom("span", null, "Browse"),
        ),
        dom(
          "div",
          { className: "section packages" },
          dom(
            "div",
            { className: "section-container" },
            dom(
              "div",
              { className: "search-container clearfix" },
              dom(
                "div",
                { className: "editor-container" },
                dom(TextEditor, { mini: true, ref: "searchEditor" }),
              ),
              dom(
                "div",
                { className: "btn-group" },
                dom(
                  "button",
                  {
                    ref: "filterAllButton",
                    className: "btn btn-default selected",
                    onclick: () => this.setFilterType("all"),
                  },
                  "All",
                ),
                dom(
                  "button",
                  {
                    ref: "filterPackagesButton",
                    className: "btn btn-default",
                    onclick: () => this.setFilterType("packages"),
                  },
                  "Packages",
                ),
                dom(
                  "button",
                  {
                    ref: "filterThemesButton",
                    className: "btn btn-default",
                    onclick: () => this.setFilterType("themes"),
                  },
                  "Themes",
                ),
              ),
            ),
            dom("div", {
              ref: "searchMessage",
              className: "alert alert-info search-message icon icon-search",
            }),
            dom("div", {
              ref: "resultsContainer",
              className: "container package-container",
              attributes: { "data-scrollbar": "none" },
            }),
            dom(
              "div",
              { ref: "browseArea", className: "browse-area" },
              dom("div", {
                ref: "browseContainer",
                className: "container package-container",
                attributes: { "data-scrollbar": "none" },
              }),
            ),
            dom(
              "div",
              { ref: "pagination", className: "catalog-pagination", style: { display: "none" } },
              dom(
                "button",
                {
                  ref: "previousPageButton",
                  className: "btn",
                  onclick: this.previousPage.bind(this),
                },
                "Previous",
              ),
              dom("span", { ref: "pageStatus" }),
              dom(
                "button",
                { ref: "nextPageButton", className: "btn", onclick: this.nextPage.bind(this) },
                "Next",
              ),
            ),
          ),
        ),
      ),
      dom(
        "section",
        { className: "chapter" },
        dom(
          "h2",
          { ref: "installHeading", className: "panel-title icon icon-repo" },
          dom("span", null, "Catalog Sources"),
        ),
        dom(
          "div",
          { className: "section packages" },
          dom(
            "div",
            { className: "section-container" },
            dom(
              "div",
              { className: "text native-key-bindings", tabIndex: "-1" },
              dom("span", { className: "icon icon-question" }),
              dom(
                "span",
                { ref: "publishedToText" },
                "Packages are installed from Git repositories such as",
                " ",
              ),
              dom(
                "a",
                { className: "link", onclick: this.didClickOpenCatalog.bind(this) },
                "GitHub",
              ),
              dom(
                "span",
                null,
                " and are installed to ",
                path.join(process.env.LUMINE_HOME, "packages"),
              ),
            ),
            dom(
              "div",
              { className: "sub-section catalog-sources" },
              dom("div", { ref: "catalogSourcesList", className: "catalog-sources-list" }),
              dom(
                "div",
                { className: "catalog-source catalog-source-add" },
                dom(
                  "div",
                  { className: "editor-container" },
                  dom(TextEditor, { mini: true, ref: "catalogEditor" }),
                ),
                dom("button", {
                  ref: "addCatalogButton",
                  type: "button",
                  className: "btn icon icon-plus catalog-source-button native-key-bindings",
                  attributes: { "aria-label": "Add catalog" },
                  onclick: this.didClickAddCatalog.bind(this),
                }),
              ),
              dom(
                "div",
                { className: "catalog-source-actions" },
                dom(
                  "div",
                  { className: "btn-group" },
                  dom(
                    "button",
                    {
                      ref: "fetchButton",
                      className: "btn icon icon-sync",
                      onclick: this.didClickFetch.bind(this),
                    },
                    "Fetch",
                  ),
                  dom(
                    "button",
                    {
                      ref: "cancelFetchButton",
                      className: "btn icon icon-x",
                      style: { display: "none" },
                      onclick: this.didClickCancelFetch.bind(this),
                    },
                    "Cancel",
                  ),
                  dom(
                    "button",
                    {
                      ref: "restoreDefaultsButton",
                      className: "btn icon icon-history",
                      onclick: this.didClickRestoreDefaults.bind(this),
                    },
                    "Restore Defaults",
                  ),
                ),
              ),
              dom("div", { ref: "catalogProgress", className: "catalog-progress text-subtle" }),
              dom(
                "div",
                {
                  ref: "catalogSourceError",
                  className: "alert alert-danger alert-dismissable",
                  style: { display: "none" },
                },
                dom("button", {
                  ref: "catalogSourceErrorClose",
                  type: "button",
                  className: "close icon icon-x native-key-bindings",
                  attributes: { "aria-label": "Dismiss catalog error" },
                  onclick: () => this.hideCatalogSourceError(),
                }),
                dom("span", { ref: "catalogSourceErrorMessage" }),
              ),
            ),
          ),
        ),
      ),
      " ",
    );
  }

  beforeShow(options) {
    // Show the persistent cache immediately. On the first run, when no cache
    // exists, begin a progressive refresh before handling an incoming search.
    if (!this.initialFetchStarted) {
      this.initialFetchStarted = true;
      if (!this.catalogFetched && this.getCatalogSources().length) {
        const initial = this.loadCatalog({ cacheOnly: true }).then((catalog) => {
          if (!this.destroyed && this.catalogPromise === initial && catalog.packages.length === 0) {
            return this.loadCatalog({ refresh: true });
          }
          return catalog;
        });
        this.catalogPromise = initial;
      }
    }

    if (options && options.uri) {
      const query = this.extractQueryFromURI(options.uri);
      if (query != null) {
        this.refs.searchEditor.setText(query);
        this.performSearch();
      }
    }
  }

  extractQueryFromURI(uri) {
    try {
      const url = new URL(uri);
      if (url.searchParams.has("source")) {
        if (url.searchParams.getAll("source").length !== 1) return null;
        return require("../catalog/install-uri")(url.searchParams.get("source"));
      }
    } catch {
      return null;
    }
    const matches = PackageNameRegex.exec(uri);
    if (matches) {
      return matches[1];
    } else {
      return null;
    }
  }

  setFilterType(filterType) {
    this.filterType = filterType;
    this.page = 1;
    const buttons = {
      all: this.refs.filterAllButton,
      packages: this.refs.filterPackagesButton,
      themes: this.refs.filterThemesButton,
    };
    for (const [type, button] of Object.entries(buttons)) {
      button.classList.toggle("selected", type === filterType);
    }
    // performSearch renders the browse list (no query) or the filtered search
    // results (query); no separate renderBrowseList call is needed.
    this.performSearch();
  }

  matchesFilter(pack) {
    if (this.filterType === "themes") return !!pack.theme;
    if (this.filterType === "packages") return !pack.theme;
    return true;
  }

  performSearch() {
    if (this.destroyed) return;
    if (this.pendingQuery) {
      clearTimeout(this.searchTimer);
      this.searchRefresh.cancel();
      this.pendingQuery = false;
    }
    // Git refs, and paths on some Git servers, are case-sensitive.
    const text = readInput(this.refs.searchEditor);
    if (text === null) {
      this.clearSearchResults();
      this.refs.browseArea.style.display = "none";
      return;
    }
    const query = text.trim();
    this.page = 1;
    if (query) {
      // Download the catalogs on the first search if the user never clicked
      // Fetch — otherwise a search would silently find nothing at all.
      if (!this.catalogFetched && this.getCatalogSources().length) {
        this.catalogPromise = this.loadCatalog();
      }
      this.refs.browseArea.style.display = "none";
      this.performSearchForQuery(query);
    } else {
      this.clearSearchResults();
      this.refs.browseArea.style.display = "";
      this.renderBrowseList();
    }
  }

  performSearchForQuery(query) {
    try {
      const parsed = parsePackageSource(query);
      cloneUrlForRepository(parsed.repository);
      const gitUrlInfo = gitHubUrlInfo.fromUrl(parsed.repository);
      return this.showGitInstallPackageCard({
        name: query,
        // The typed query is the exact source to install — it may carry a
        // selector (e.g. "owner/repo@0.4.0"), which the bare `repository` drops.
        installSource: parsed.source,
        repository: parsed.repository,
        gitUrlInfo: gitUrlInfo && gitUrlInfo.type === "github" ? gitUrlInfo : null,
      });
    } catch {
      return this.searchCatalog(query);
    }
  }

  clearSearchResults() {
    const generation = (this.searchGeneration = (this.searchGeneration || 0) + 1);
    this.retireGitPackageCard();
    this.clearPackageCards(this.catalogPackageCards);
    if (this.destroyed || generation !== this.searchGeneration) return;
    this.setSearchPending(false);
    this.refs.resultsContainer.innerHTML = "";
    this.refs.searchMessage.style.display = "none";
  }

  showGitHubOnlyMessage(_query) {
    this.retireGitPackageCard();
    this.setSearchPending(false);
    this.refs.resultsContainer.innerHTML = "";
    this.clearPackageCards(this.catalogPackageCards);
    this.refs.searchMessage.textContent = `No packages match “${_query}”. You can also enter owner/repo directly.`;
    this.refs.searchMessage.style.display = "";
  }

  retireGitPackageCard() {
    clearTimeout(this.manualLoadingTimer);
    const card = this.currentGitPackageCard;
    this.currentGitPackageCard = null;
    if (!card) return;
    // Keep a visible row under the same ownership as other search results
    // until the new selection is ready. A staged card can retire immediately.
    if (this.refs.resultsContainer.contains(card.element)) this.catalogPackageCards.push(card);
    else card.destroy();
  }

  showGitInstallPackageCard(pack) {
    if (this.destroyed) return;
    const generation = (this.searchGeneration = (this.searchGeneration || 0) + 1);
    this.retireGitPackageCard();
    this.refs.searchMessage.style.display = "none";
    const current = () => !this.destroyed && generation === this.searchGeneration;
    if (!current()) return;

    const pendingPack = {
      ...pack,
      originKey: packageOrigin(pack),
      status: "validating",
      refs: { tags: [], branches: null },
    };
    const card = this.getPackageCardView(pendingPack);
    if (!current()) {
      card.destroy();
      return;
    }
    this.currentGitPackageCard = card;
    card.displayGitPackageInstallInformation();

    if (typeof this.catalogClient.hydrateManualSource === "function") {
      this.setSearchPending(true);
      this.manualLoadingTimer = setTimeout(() => {
        if (current() && this.currentGitPackageCard === card)
          this.replaceCurrentGitPackageCardView();
      }, loadingDelay);
      this.catalogClient.hydrateManualSource(pack.installSource).then(
        (hydrated) => {
          if (current() && this.currentGitPackageCard === card)
            this.updateGitPackageCard({ ...pack, ...hydrated });
        },
        (error) =>
          current() &&
          this.currentGitPackageCard === card &&
          this.updateGitPackageCard({
            ...pendingPack,
            status: "error",
            error: error.message,
          }),
      );
    } else this.replaceCurrentGitPackageCardView();
  }

  updateGitPackageCard(pack) {
    if (this.destroyed) return;
    const generation = this.searchGeneration;
    this.retireGitPackageCard();
    if (this.destroyed || generation !== this.searchGeneration) return;

    const card = this.getPackageCardView(pack);
    if (this.destroyed || generation !== this.searchGeneration) {
      card.destroy();
      return;
    }
    this.currentGitPackageCard = card;
    this.replaceCurrentGitPackageCardView();
  }

  replaceCurrentGitPackageCardView() {
    const card = this.currentGitPackageCard;
    const generation = this.searchGeneration;
    this.clearPackageCards(this.catalogPackageCards);
    if (
      this.destroyed ||
      generation !== this.searchGeneration ||
      card !== this.currentGitPackageCard
    )
      return;
    const fragment = document.createDocumentFragment();
    this.addPackageCardView(fragment, card);
    this.refs.resultsContainer.replaceChildren(fragment);
    this.updatePagination(0);
    this.setSearchPending(false);
  }

  async search(query) {
    return this.searchCatalog(query);
  }

  addPackageViews(container, packages) {
    for (const pack of packages) {
      this.addPackageCardView(container, this.getPackageCardView(pack));
    }
  }

  addPackageCardView(container, packageCard) {
    const packageRow = document.createElement("div");
    packageRow.classList.add("row");
    packageRow.appendChild(packageCard.element);
    container.appendChild(packageRow);
  }

  getPackageCardView(pack) {
    const card = new PackageCard(pack, this.settingsView, this.packageManager, {
      back: "Install",
      onPackUpdated: (updatedPack) => {
        if (!card.destroyed && !card.element.closest("[inert]"))
          this.rememberSelectedPack(updatedPack);
      },
    });
    return card;
  }

  rememberSelectedPack(updatedPack) {
    const origin = packageOrigin(updatedPack);
    this.catalogPackages = this.catalogPackages.map((pack) =>
      packageOrigin(pack) === origin ? updatedPack : pack,
    );
    this.searchPackages = this.searchPackages.map((pack) =>
      packageOrigin(pack) === origin ? updatedPack : pack,
    );
  }

  abandonCatalogLoad() {
    const load = this.catalogLoad;
    if (!load) return;
    this.catalogLoad = null;
    clearTimeout(load.loadingTimer);
    load.cancelRender();
    this.refs.catalogProgress.textContent = load.previousProgress;
    load.publicationController.abort();
    load.controller.abort();
  }

  async loadCatalog({ refresh = false, cacheOnly = false } = {}) {
    if (this.destroyed) return { packages: this.catalogPackages };
    const generation = (this.catalogGeneration = (this.catalogGeneration || 0) + 1);
    this.abandonCatalogLoad();
    const current = () => !this.destroyed && generation === this.catalogGeneration;
    if (!current()) return { packages: this.catalogPackages };
    if (!cacheOnly) this.catalogFetched = true;
    this.catalogIndexing = !cacheOnly;
    const sources = this.getCatalogSources();
    this.refs.fetchButton.classList.remove("is-checking");
    this.refs.cancelFetchButton.style.display = "none";
    this.refs.cancelFetchButton.disabled = false;
    this.dismissCatalogFetchNotifications();
    if (!current()) return { packages: this.catalogPackages };
    // Keep the published page intact until the first batch is ready. A refresh
    // starts from an empty collection so deleted records cannot leak back in.
    const previousPackages = this.catalogPackages;
    const progressive = new Map(
      refresh ? [] : previousPackages.map((pack) => [packageOrigin(pack), pack]),
    );
    let renderTimer = null;
    let pendingRecords = 0;
    const cancelRender = () => {
      if (renderTimer) {
        clearTimeout(renderTimer);
        renderTimer = null;
      }
    };
    const controller = new AbortController();
    const publicationController = new AbortController();
    const load = {
      controller,
      publicationController,
      cancelRender,
      refresh,
      previousProgress: this.refs.catalogProgress.textContent,
      progress: "Fetching…",
    };
    this.catalogLoad = load;
    if (!cacheOnly) {
      load.loadingTimer = setTimeout(() => {
        load.loadingTimer = null;
        this.refs.fetchButton.classList.toggle("is-checking", refresh);
        this.refs.cancelFetchButton.style.display = refresh ? "" : "none";
        this.refs.catalogProgress.textContent = load.progress;
        if (load.incompleteSearch === this.searchGeneration && load.incompleteSearch != null)
          this.refs.searchMessage.style.display = "";
      }, loadingDelay);
    }
    const flushRender = () => {
      cancelRender();
      pendingRecords = 0;
      if (!current()) return;
      this.catalogPackages = Array.from(progressive.values());
      this.renderCatalogPackages();
    };
    const scheduleRender = () => {
      // Redraw once every 50 hydrated packages, with a time-based fallback
      // so the trailing few still appear promptly.
      if (++pendingRecords >= 50) {
        flushRender();
      } else if (!renderTimer) {
        renderTimer = setTimeout(flushRender, 5000);
      }
    };

    try {
      const result = await this.catalogClient.loadAll(sources, {
        refresh,
        cacheOnly,
        signal: controller.signal,
        publicationSignal: publicationController.signal,
        canPublish: current,
        onProgress: ({ processed, total, errors }) => {
          if (!current() || this.catalogLoad !== load) return;
          load.progress = `${processed} / ${total} processed · ${errors} error(s)`;
          if (load.loadingTimer == null) this.refs.catalogProgress.textContent = load.progress;
        },
        onRecord: (pack) => {
          if (!current() || this.catalogLoad !== load) return;
          progressive.set(packageOrigin(pack), pack);
          scheduleRender();
        },
      });
      if (!current()) return { packages: this.catalogPackages };
      cancelRender();
      this.catalogPackages = result.packages;
      this.catalogIndexing = false;
      if (
        !cacheOnly &&
        !result.cached &&
        !result.cancelled &&
        !result.superseded &&
        typeof this.packageManager.mergeCatalogUpdates === "function"
      ) {
        this.packageManager.mergeCatalogUpdates(result.packages);
      }
      if (!current()) return { packages: this.catalogPackages };
      this.updateCatalogProgressTooltip(result.packages);
      if (!current()) return { packages: this.catalogPackages };
      this.renderCatalogPackages();
      if (!current()) return { packages: this.catalogPackages };
      const stamp = result.lastFetch ? new Date(result.lastFetch).toLocaleString() : "never";
      this.refs.catalogProgress.textContent = `${result.packages.length} package(s) · last Fetch ${stamp}${
        result.cancelled ? " · cancelled" : ""
      }${
        result.pendingSources && result.pendingSources.length
          ? ` · ${result.pendingSources.length} source(s) pending Fetch`
          : ""
      }`;
      if (result.errors && result.errors.length) {
        // One notification for the whole fetch, listing each failed source, so a
        // catalog with many bad entries doesn't bury the screen in toasts.
        const detail = result.errors.map((e) => `${e.source}: ${e.message}`).join("\n");
        this.catalogFetchNotifications.push(
          lumine.notifications.addWarning(
            `${result.errors.length} catalog source(s) failed to load.`,
            { persistent: true, detail, detailCollapsed: result.errors.length > 1 },
          ),
        );
      }
      return { schemaVersion: 2, packages: this.catalogPackages };
    } catch (error) {
      if (current()) {
        this.catalogIndexing = false;
        if (cacheOnly) {
          this.catalogPackages = [];
          this.refs.catalogProgress.textContent = "";
          this.updateCatalogProgressTooltip([]);
        } else {
          this.catalogPackages = previousPackages;
          this.refs.catalogProgress.textContent = load.previousProgress;
        }
        this.renderCatalogPackages();
      }
      if (current()) {
        this.catalogFetchNotifications.push(
          notifyPackageError(this.packageManager, error, "Failed to load the package catalog."),
        );
      }
      return { schemaVersion: 2, packages: this.catalogPackages };
    } finally {
      clearTimeout(load.loadingTimer);
      cancelRender();
      if (this.catalogLoad === load) this.catalogLoad = null;
      if (current()) {
        this.catalogIndexing = false;
        this.refs.browseContainer.inert = this.pendingQuery === true;
        this.refs.fetchButton.classList.remove("is-checking");
        this.refs.cancelFetchButton.style.display = "none";
        this.refs.cancelFetchButton.disabled = false;
      }
    }
  }

  // Lists the repositories that failed to hydrate (with their error messages) in
  // a tooltip on the progress line, so the "N error(s)" count is explorable.
  updateCatalogProgressTooltip(packages) {
    if (this.catalogProgressTooltip) {
      this.catalogProgressTooltip.dispose();
      this.catalogProgressTooltip = null;
    }
    const failed = (packages || []).filter(
      (pack) => (pack.status === "error" || pack.status === "stale") && pack.error,
    );
    this.refs.catalogProgress.classList.toggle("has-errors", failed.length > 0);
    if (!failed.length) return;
    const escape = (text) =>
      String(text).replace(
        /[&<>"']/g,
        (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
      );
    const entries = failed.map((pack) => ({
      title: `<strong>${escape(pack.originKey || pack.name || "")}</strong>: ${escape(pack.error)}`,
    }));
    entries[0].html = true;
    entries[0].class = "catalog-progress-tooltip";
    this.catalogProgressTooltip = lumine.tooltips.addComposite(this.refs.catalogProgress, entries);
  }

  // Renders `packs` into `container`, reusing any existing card whose pack
  // object is unchanged (identity). Filter and page switches keep the same pack
  // objects, so no card is rebuilt; a fetch replaces the objects it re-hydrates,
  // so only those cards rebuild. This keeps switching "All"/"Packages" and
  // paging cheap instead of destroying and recreating up to 50 cards each time.
  renderCardList(container, cards, packs) {
    if (this.destroyed) return Promise.resolve();
    this.cardRenderOwners ??= new WeakMap();
    const owner = {};
    this.cardRenderOwners.set(cards, owner);
    if (
      cards.length === packs.length &&
      container.childElementCount === packs.length &&
      cards.every((card, index) => card.pack === packs[index])
    )
      return Promise.resolve();
    const searchGeneration = this.searchGeneration;
    const catalogGeneration = this.catalogGeneration;
    const current = () =>
      !this.destroyed &&
      this.cardRenderOwners.get(cards) === owner &&
      this.searchGeneration === searchGeneration &&
      this.catalogGeneration === catalogGeneration;
    const previous = cards.slice();
    const pool = new Map();
    for (const card of previous) {
      const key = packageOrigin(card.pack) || card.pack.name;
      if (!pool.has(key)) pool.set(key, card);
    }
    const next = [];
    const allocated = [];
    let published = false;
    const retire = () => {
      if (!published) {
        for (const card of allocated) if (!cards.includes(card)) card.destroy();
      }
      return Promise.resolve();
    };
    const reused = new Set();
    for (const pack of packs) {
      const key = packageOrigin(pack) || pack.name;
      const pooled = pool.get(key);
      if (pooled && pooled.pack === pack && !reused.has(pooled)) {
        reused.add(pooled);
        next.push(pooled);
      } else {
        const card = this.getPackageCardView(pack);
        allocated.push(card);
        if (!current()) return retire();
        next.push(card);
      }
    }
    cards.splice(0, cards.length, ...next);
    published = true;
    for (const card of previous) {
      if (!reused.has(card) && !cards.includes(card)) card.destroy();
    }
    if (!current()) return retire();
    const fragment = document.createDocumentFragment();
    for (const card of next) {
      this.addPackageCardView(fragment, card);
    }
    container.replaceChildren(fragment);
    return Promise.resolve();
  }

  renderBrowseList() {
    if (this.destroyed) return Promise.resolve();
    this.refs.browseContainer.inert = false;
    this.refs.pagination.inert = false;
    const origins = new Set();
    const packages = this.catalogPackages
      .filter((pack) => this.matchesFilter(pack))
      .filter((pack) => {
        const key = packageOrigin(pack);
        if (key && origins.has(key)) return false;
        if (key) origins.add(key);
        return true;
      })
      .sort(
        (left, right) =>
          Number(right.featured === true) - Number(left.featured === true) ||
          left.name.localeCompare(right.name) ||
          packageOrigin(left).localeCompare(packageOrigin(right)),
      );
    this.updatePagination(packages.length);
    const start = (this.page - 1) * this.pageSize;
    return this.renderCardList(
      this.refs.browseContainer,
      this.browsePackageCards,
      packages.slice(start, start + this.pageSize),
    );
  }

  updatePagination(total) {
    const pages = Math.max(1, Math.ceil(total / this.pageSize));
    this.page = Math.min(this.page, pages);
    this.refs.pagination.style.display = total > this.pageSize ? "" : "none";
    this.refs.pageStatus.textContent = `Page ${this.page} of ${pages} · ${total} result(s)`;
    this.refs.previousPageButton.disabled = this.page <= 1;
    this.refs.nextPageButton.disabled = this.page >= pages;
  }

  previousPage() {
    if (this.page <= 1) return;
    this.page--;
    const rendering = this.renderActivePage();
    this.scrollActivePackageListToTop();
    return rendering;
  }

  nextPage() {
    this.page++;
    const rendering = this.renderActivePage();
    this.scrollActivePackageListToTop();
    return rendering;
  }

  scrollActivePackageListToTop() {
    const text = readInput(this.refs.searchEditor);
    if (text === null) return;
    const container = text.trim() ? this.refs.resultsContainer : this.refs.browseContainer;
    container.scrollIntoView({ block: "start" });
  }

  renderActivePage() {
    const text = readInput(this.refs.searchEditor);
    if (text === null) return;
    if (text.trim()) {
      return this.renderSearchList(this.searchPackages);
    }
    return this.renderBrowseList();
  }

  // Scores a package against the query by name and keywords only. Descriptions
  // are deliberately excluded: fuzzy-matching prose produced noisy hits (e.g.
  // "ui" matching a syntax theme whose description mentions "Seti UI").
  scorePackage(pack, query) {
    const name = pack.name.toLowerCase();
    if (name === query) return 1000;
    if (name.startsWith(query)) return 800;
    if (name.includes(query)) return 600;

    const keywords = (pack.keywords || []).map((keyword) => keyword.toLowerCase());
    if (keywords.includes(query)) return 400;
    if (keywords.some((keyword) => keyword.includes(query))) return 300;

    // Typo-tolerant fallback on the name only.
    return (lumine.tools.fuzzyMatcher.score(name, query) || 0) > 0 ? 100 : 0;
  }

  scoreCatalog(query) {
    const normalizedQuery = query.trim().toLowerCase();
    return this.catalogPackages
      .filter((pack) => this.matchesFilter(pack))
      .map((pack) => ({ pack, score: this.scorePackage(pack, normalizedQuery) }))
      .filter(({ score }) => score > 0)
      .sort(
        (left, right) => right.score - left.score || left.pack.name.localeCompare(right.pack.name),
      )
      .map(({ pack }) => pack);
  }

  addResultCard(pack, byOrigin, results) {
    const key = packageOrigin(pack);
    if (key && byOrigin.has(key)) {
      // A duplicate (the same repository listed by a second catalog) does not
      // add a second card, but its catalog provenance is recorded on the card
      // that is kept.
      const index = byOrigin.get(key);
      results[index] = this.mergeCatalogProvenance(results[index], pack);
      return;
    }
    if (key) byOrigin.set(key, results.length);
    results.push(pack);
  }

  // Adds the duplicate's catalog sources/selectors to the kept card without
  // mutating the cached record (returns a copy).
  mergeCatalogProvenance(kept, duplicate) {
    const keptSources = kept.catalogSources || [];
    const newSources = (duplicate.catalogSources || []).filter(
      (source) => !keptSources.includes(source),
    );
    if (!newSources.length) return kept;
    const newSelectors = (duplicate.catalogSelectors || []).filter((entry) =>
      newSources.includes(entry.catalogSource),
    );
    return {
      ...kept,
      catalogSources: [...keptSources, ...newSources],
      catalogSelectors: [...(kept.catalogSelectors || []), ...newSelectors],
    };
  }

  renderSearchList(packages) {
    if (this.destroyed) return Promise.resolve();
    this.setSearchPending(false);
    this.updatePagination(packages.length);
    const start = (this.page - 1) * this.pageSize;
    return this.renderCardList(
      this.refs.resultsContainer,
      this.catalogPackageCards,
      packages.slice(start, start + this.pageSize),
    );
  }

  renderIncompleteSearch(query) {
    this.searchPackages = this.scoreCatalog(query);
    if (this.searchPackages.length || !this.catalogPackageCards.length)
      this.renderSearchList(this.searchPackages);
    else this.setSearchPending(true);
    this.refs.searchMessage.textContent =
      "Catalog indexing is still in progress; these search results are incomplete.";
    if (this.catalogLoad) this.catalogLoad.incompleteSearch = this.searchGeneration;
    this.refs.searchMessage.style.display = this.catalogLoad?.loadingTimer == null ? "" : "none";
  }

  setSearchPending(pending) {
    this.refs.resultsContainer.inert = pending;
    this.refs.pagination.inert = pending;
  }

  renderCatalogPackages() {
    if (this.pendingQuery) return;
    const text = readInput(this.refs.searchEditor);
    if (text === null) return;
    const query = text.trim();
    if (!query) return this.renderBrowseList();
    if (this.currentGitPackageCard) return;
    if (this.catalogIndexing) return this.renderIncompleteSearch(query);
    return this.renderCatalogSearch(query);
  }

  dismissCatalogFetchNotifications() {
    if (!this.catalogFetchNotifications) return;
    for (const notification of this.catalogFetchNotifications) notification.dismiss();
    this.catalogFetchNotifications = [];
  }

  async searchCatalog(query) {
    if (this.destroyed) return [];
    const generation = (this.searchGeneration = (this.searchGeneration || 0) + 1);
    this.retireGitPackageCard();
    if (this.destroyed || generation !== this.searchGeneration) return [];
    this.setSearchPending(true);
    this.refs.searchMessage.style.display = "none";

    if (this.catalogIndexing) this.renderIncompleteSearch(query);
    const catalogPromise = this.catalogPromise;
    await catalogPromise;
    if (
      this.destroyed ||
      generation !== this.searchGeneration ||
      catalogPromise !== this.catalogPromise
    ) {
      return [];
    }
    return this.renderCatalogSearch(query);
  }

  async renderCatalogSearch(query) {
    this.refs.searchMessage.style.display = "none";

    // Catalog results, deduplicated by repository.
    const byOrigin = new Map();
    const results = [];
    for (const pack of this.scoreCatalog(query)) {
      this.addResultCard(pack, byOrigin, results);
    }

    if (results.length === 0) {
      this.searchPackages = [];
      this.updatePagination(0);
      this.showGitHubOnlyMessage(query);
      return [];
    }
    this.searchPackages = results;
    await this.renderSearchList(results);
    return results;
  }

  clearPackageCards(cards) {
    for (const card of cards.splice(0)) card.destroy();
  }

  getCatalogSources() {
    const sources = lumine.config.get("settings-view.packageCatalogs");
    return Array.isArray(sources)
      ? sources.filter((source) => typeof source === "string" && source.trim())
      : [];
  }

  clearSourceEditors() {
    this.sourceDisposables.dispose();
    this.sourceDisposables = new CompositeDisposable();
    while (this.sourceEditors.length) this.sourceEditors.pop().destroy();
  }

  showCatalogSourceError(message) {
    this.refs.catalogSourceErrorMessage.textContent = message;
    this.refs.catalogSourceError.style.display = "";
  }

  hideCatalogSourceError() {
    this.refs.catalogSourceError.style.display = "none";
  }

  renderCatalogSources() {
    this.clearSourceEditors();
    this.refs.catalogSourcesList.innerHTML = "";
    this.hideCatalogSourceError();
    this.getCatalogSources().forEach((source, index) => {
      const row = document.createElement("div");
      row.className = "catalog-source";

      const editorContainer = document.createElement("div");
      editorContainer.className = "editor-container";
      const editor = lumine.workspace.buildTextEditor({ mini: true });
      editor.setText(source);
      editorContainer.appendChild(editor.element);
      this.sourceEditors.push(editor);

      const commit = () => {
        const text = readInput(editor, 32768, "Catalog URL");
        if (text === null) return;
        const value = text.trim();
        if (value !== source) this.updateCatalogSource(index, value);
      };
      this.sourceDisposables.add(lumine.commands.add(editor.element, "core:confirm", commit));
      editor.element.addEventListener("blur", commit);
      this.sourceDisposables.add(
        new Disposable(() => editor.element.removeEventListener("blur", commit)),
      );

      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "btn icon icon-x catalog-source-button native-key-bindings";
      removeButton.setAttribute("aria-label", "Remove catalog");
      removeButton.onclick = () => this.removeCatalogSource(index);
      this.sourceDisposables.add(lumine.tooltips.add(removeButton, { title: "Remove catalog" }));

      row.appendChild(editorContainer);
      row.appendChild(removeButton);
      this.refs.catalogSourcesList.appendChild(row);
    });
  }

  didClickAddCatalog() {
    const text = readInput(this.refs.catalogEditor, 32768, "Catalog URL");
    if (text === null) return;
    const source = text.trim();
    try {
      const normalized = normalizeCatalogSource(source);
      const sources = this.getCatalogSources();
      if (sources.some((existing) => normalizeCatalogSource(existing) === normalized)) {
        throw new Error("That catalog is already configured.");
      }
      lumine.config.set("settings-view.packageCatalogs", [...sources, source]);
      this.refs.catalogEditor.setText("");
    } catch (error) {
      this.showCatalogSourceError(error.message);
    }
  }

  didClickFetch() {
    this.catalogPromise = this.loadCatalog({ refresh: true });
  }

  didClickCancelFetch() {
    const load = this.catalogLoad;
    if (!load?.refresh || load.controller.signal.aborted) return;
    this.refs.catalogProgress.textContent += " · cancelling…";
    this.refs.cancelFetchButton.disabled = true;
    load.controller.abort();
  }

  didClickRestoreDefaults() {
    lumine.config.unset("settings-view.packageCatalogs");
    this.renderCatalogSources();
  }

  removeCatalogSource(index) {
    const sources = this.getCatalogSources();
    lumine.config.set(
      "settings-view.packageCatalogs",
      sources.filter((_source, sourceIndex) => sourceIndex !== index),
    );
  }

  updateCatalogSource(index, source) {
    const value = source.trim();
    try {
      const normalized = normalizeCatalogSource(value);
      const sources = this.getCatalogSources();
      if (
        sources.some(
          (existing, sourceIndex) =>
            sourceIndex !== index && normalizeCatalogSource(existing) === normalized,
        )
      ) {
        throw new Error("That catalog is already configured.");
      }
      const updated = [...sources];
      updated[index] = value;
      lumine.config.set("settings-view.packageCatalogs", updated);
    } catch (error) {
      this.renderCatalogSources();
      this.showCatalogSourceError(error.message);
    }
  }

  didClickOpenCatalog(event) {
    event.preventDefault();
    void openExternal(this.catalogURL);
  }
};
