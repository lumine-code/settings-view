const readInput = require("../settings/read-input");
const stopCommandPropagation = require("../controls/stop-command-propagation");
const { TextEditor, CompositeDisposable, Disposable } = require("lumine");
const etch = require("@lumine-code/etch");
const { dom } = etch;
const CollapsibleSectionPanel = require("../settings/collapsible-section-panel");
const PanelRefresh = require("../controls/panel-refresh");
const SearchSettingView = require("../settings/search-setting-view");
const recentSettings = require("../settings/recent-settings");
const scopeContext = require("../settings/scope-context");
const bindModifiedFilter = require("../settings/modified-filter");

const MODIFIED_TOKEN = /(?:^|\s)@modified(?=\s|$)/gi;

const { panels, destination } = require("../navigation");
const MAX_RESULTS = 100;

module.exports = class SearchSettingsPanel extends CollapsibleSectionPanel {
  constructor(settingsView) {
    super();
    this.settingsView = settingsView;
    this.searchResults = [];
    this.recentViews = [];
    this.searchState = "initial";
    this.activeFilter = "all";
    this.settingsSchema = lumine.config.schema.properties;

    this.categories = panels.filter(
      (panel) =>
        panel.namespace || panel.id === "Packages" || (panel.id === "System" && panel.enabled()),
    );
    etch.initialize(this);
    this.refs.searchEditor.element.setAttribute("aria-label", "Search settings");
    this.filterButtons = { all: this.refs.allFilter };
    for (const { id, namespace } of this.categories) {
      const key = namespace ?? id.toLowerCase();
      this.filterButtons[key] = this.refs[key + "Filter"];
    }
    for (const [key, button] of Object.entries(this.filterButtons))
      button.dataset.searchFilter = key;
    this.updateFilterButtons();

    this.searchRefresh = new PanelRefresh(this.element, () => this.matchSettings());
    this.recentRefresh = new PanelRefresh(this.element, () => {
      if (this.searchState === "initial") this.renderRecentSettings();
    });
    this.subscriptions = new CompositeDisposable(this.searchRefresh, this.recentRefresh);
    this.subscriptions.add(
      recentSettings.onDidChange(() => {
        if (this.searchState === "initial") this.recentRefresh.request();
      }),
    );
    const refreshModified = (event) => {
      if (
        !scopeContext.getModifiedOnly() &&
        !(
          this.searchState !== "initial" &&
          (event?.affectsConfiguration?.("settings-view.searchSettingsMetadata") ||
            event?.affectsConfiguration?.("settings-view.searchSettingsMinimumScore"))
        )
      )
        return;
      clearTimeout(this.refreshTimer);
      this.refreshTimer = setTimeout(() => this.searchRefresh.request(), 0);
    };
    this.subscriptions.add(
      scopeContext.onDidChange(refreshModified),
      scopeContext.onDidChangeTarget(refreshModified),
      lumine.config.onDidChangeConfiguration(refreshModified),
      lumine.packages.onDidActivateInitialPackages(refreshModified),
    );
    this.subscriptions.add(this.handleEvents());
    this.subscriptions.add(this.handlePanelEvents());
    this.subscriptions.add(
      lumine.scrollbars.bindNavigation(this.element, { wheel: true }),
      lumine.commands.add(
        this.element,
        stopCommandPropagation({
          "core:cancel": () => this.clearSearch(),
        }),
      ),
    );

    this.subscriptions.add(
      this.refs.searchEditor.onDidStopChanging(() => {
        if (this.matchedRevision !== this.refs.searchEditor.getBuffer().getTextRevision())
          this.searchRefresh.request();
      }),
    );

    // A package that declares its settings from its main module rather than from
    // `package.json` only registers them once it activates, which is after a
    // restored window has already painted this panel. Recompose the list then so
    // a recently-opened setting belonging to such a package is not dropped.
    this.subscriptions.add(
      lumine.packages.onDidActivateInitialPackages(() => {
        if (this.searchState === "initial") this.recentRefresh.request();
      }),
    );

    if (!scopeContext.getModifiedOnly()) this.updateSearchState("initial");
  }

  focus() {
    this.refs.searchEditor.element.focus({ preventScroll: true });
  }

  show() {
    this.element.style.display = "";
    // Opening a setting leaves this panel and comes back to it, so the list is
    // stale by the time it is shown again.
    if (scopeContext.getModifiedOnly()) this.searchRefresh.request();
    else this.searchRefresh.flush();
    if (this.searchState === "initial") this.recentRefresh.request();
    else this.recentRefresh.cancel();
  }

  destroy() {
    clearTimeout(this.refreshTimer);
    this.subscriptions.dispose();
    this.clearSearchResults();
    this.clearRecentSettings();
    return etch.destroy(this);
  }

  update() {}

  render() {
    return dom(
      "div",
      {
        className: "panels-item search-settings-panel",
        tabIndex: "-1",
        dataset: { scrollbarKind: "panel" },
      },
      dom(
        "h1",
        { className: "panel-title icon icon-search" },
        dom("span", null, "Search Settings"),
      ),
      dom(
        "section",
        { className: "section" },
        dom(
          "div",
          { className: "section-container" },
          dom(
            "p",
            { className: "search-settings-help text-subtle" },
            "Find settings by name, description, or configuration key.",
          ),
          dom(
            "div",
            { className: "search-settings-input-row" },
            dom(
              "div",
              { className: "editor-container" },
              dom(TextEditor, {
                ref: "searchEditor",
                mini: true,
                placeholderText: "Search settings",
              }),
            ),
            dom("button", {
              ref: "clearButton",
              type: "button",
              className:
                "btn btn-default close-icon icon icon-x search-settings-clear native-key-bindings",
              attributes: { "aria-label": "Clear settings search" },
              title: "Clear search",
            }),
          ),
          dom(
            "div",
            { className: "search-settings-filter-row" },
            dom(
              "div",
              {
                ref: "filterGroup",
                className: "btn-group search-settings-filters",
                role: "group",
                attributes: { "aria-label": "Filter settings by category" },
              },
              dom(
                "button",
                { ref: "allFilter", type: "button", className: "btn selected" },
                "All Categories",
              ),
              this.categories.map(({ id, label, namespace }) =>
                dom(
                  "button",
                  {
                    ref: (namespace ?? id.toLowerCase()) + "Filter",
                    type: "button",
                    className: "btn",
                  },
                  label ?? id,
                ),
              ),
            ),
            dom("div", { ref: "modificationGroup" }),
          ),
          dom("div", {
            ref: "searchStatus",
            className: "search-settings-status text-subtle",
            role: "status",
            attributes: { "aria-live": "polite" },
          }),
          dom(
            "section",
            { ref: "recentSection", className: "sub-section search-results" },
            dom("h3", { className: "sub-section-heading icon icon-history" }, "Recently opened"),
            dom("div", {
              ref: "recentResults",
              className: "container package-container",
              role: "list",
              attributes: { "data-scrollbar": "none" },
            }),
          ),
          dom(
            "section",
            { ref: "resultsSection", className: "sub-section search-results" },
            dom(
              "h3",
              { ref: "searchHeader", className: "sub-section-heading icon icon-list-unordered" },
              "Results",
            ),
            dom("div", {
              ref: "searchResults",
              className: "container package-container",
              role: "list",
              attributes: { "data-scrollbar": "none" },
            }),
          ),
        ),
      ),
    );
  }

  handlePanelEvents() {
    const clearHandler = () => this.clearSearch();
    this.refs.clearButton.addEventListener("click", clearHandler);

    const filterHandler = (event) => {
      const button = event.target.closest("[data-search-filter]");
      if (button) this.setFilter(button.dataset.searchFilter);
    };
    this.refs.filterGroup.addEventListener("click", filterHandler);

    return new CompositeDisposable(
      bindModifiedFilter(this.refs.modificationGroup, (modified) => {
        const text = readInput(this.refs.searchEditor);
        // A query edit also changes the shared selection. Avoid rewriting the
        // text or moving the caret when this search was the source.
        if (text === null || this.parseQuery(text).modified === modified) return;
        this.refs.searchEditor.setText(
          modified ? ("@modified " + text).trim() : text.replace(MODIFIED_TOKEN, "").trim(),
        );
        this.searchRefresh.request();
      }),
      new Disposable(() => this.refs.clearButton.removeEventListener("click", clearHandler)),
      new Disposable(() => this.refs.filterGroup.removeEventListener("click", filterHandler)),
    );
  }

  clearSearch() {
    if (this.refs.searchEditor.getBuffer().getLength()) {
      this.refs.searchEditor.setText("");
    }
    this.matchSettings();
    this.focus();
  }

  setFilter(filter) {
    this.activeFilter = filter;
    this.updateFilterButtons();
    this.matchSettings();
  }

  updateFilterButtons() {
    for (const [filter, button] of Object.entries(this.filterButtons)) {
      const selected = this.activeFilter === filter;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", selected ? "true" : "false");
    }
  }

  matchSettings() {
    clearTimeout(this.refreshTimer);
    this.matchedRevision = this.refs.searchEditor.getBuffer().getTextRevision();
    const text = readInput(this.refs.searchEditor);
    if (text === null) {
      this.clearSearchResults();
      this.updateSearchState("unavailable");
      this.refs.searchStatus.textContent = "Search is unavailable until the query is shortened.";
      return;
    }
    this.filterSettings(text.trim());
  }

  // `etch.destroy` detaches on the next animation frame, so the container has to
  // be emptied here or the outgoing cards linger beside the incoming ones.
  clearSearchResults() {
    for (const result of this.searchResults) result.destroy();
    this.searchResults = [];
    this.refs.searchResults.innerHTML = "";
  }

  clearRecentSettings() {
    for (const view of this.recentViews) view.destroy();
    this.recentViews = [];
    this.refs.recentResults.innerHTML = "";
  }

  // Rebuilds the recently-opened list and shows or hides its section to match.
  // Every path that can change the list routes through here, so the section is
  // never left standing with stale or no content.
  renderRecentSettings() {
    this.clearRecentSettings();

    const paths = recentSettings.getPaths();
    // Skipped rather than folded into the loop below: with nothing to show there
    // is no reason to walk the whole config schema.
    if (paths.length > 0) {
      const settingsByPath = new Map(
        this.collectSettings(this.settingsSchema).map((setting) => [setting.path, setting]),
      );

      for (const path of paths) {
        // A setting whose package has since been uninstalled is no longer in the
        // schema, and one the Settings UI cannot represent was never collected.
        const setting = settingsByPath.get(path);
        if (!setting) continue;
        const view = new SearchSettingView(setting, this.settingsView);
        this.refs.recentResults.appendChild(view.element);
        this.recentViews.push(view);
      }
    }

    this.refs.recentSection.style.display =
      this.searchState === "initial" && this.recentViews.length ? "" : "none";
  }

  filterSettings(text) {
    const { searchTerm, filter, modified } = this.parseQuery(text);
    scopeContext.setModifiedOnly(modified);
    if (!searchTerm && !modified) {
      this.clearSearchResults();
      this.updateSearchState("initial");
      return [];
    }

    // Inspect the exact target once. Resolving each key separately would clone
    // the user's configuration for every setting on each keystroke.
    const overrides = modified
      ? (lumine.config.inspect(null, {
          local: scopeContext.getTarget() === "window",
          scopeSelector: scopeContext.get(),
        }).overrideValue ?? {})
      : undefined;
    const rankedResults = this.collectSettings(this.settingsSchema, overrides).filter((setting) => {
      if (filter === "all") return true;
      const { panel } = destination(setting.path);
      return (panel?.namespace ?? panel?.id.toLowerCase() ?? "packages") === filter;
    });

    if (!searchTerm) return this.renderResults(rankedResults, searchTerm);

    for (const setting of rankedResults) {
      // The highlight spans are literal matches in the title and path.
      // Scoring a description needs no per-character trace.
      setting.rank = this.generateRanks(
        searchTerm,
        setting.title,
        setting.description,
        setting.namespace,
        setting.path.slice(setting.namespace.length + 1),
        false,
      );
    }

    return this.processRanks(rankedResults, searchTerm);
  }

  parseQuery(text) {
    const stripped = text.replace(MODIFIED_TOKEN, "").trim();
    const prefix = /^(general|core|editor|git|appearance|system|packages):\s*/i.exec(stripped);
    return {
      modified: stripped !== text.trim(),
      searchTerm: prefix ? stripped.slice(prefix[0].length).trim() : stripped,
      filter: prefix
        ? ({ general: "core", appearance: "theme" }[prefix[1].toLowerCase()] ??
          prefix[1].toLowerCase())
        : this.activeFilter,
    };
  }

  collectSettings(schemaByNamespace, overrides) {
    const results = [];
    for (const namespace of Object.keys(schemaByNamespace || {})) {
      const namespaceSchema = schemaByNamespace[namespace];
      if (!namespaceSchema || namespaceSchema.type !== "object") continue;
      if (overrides && (!Object.hasOwn(overrides, namespace) || overrides[namespace] == null))
        continue;
      this.collectSchemaProperties(
        results,
        namespace,
        [],
        namespaceSchema.properties,
        overrides?.[namespace],
      );
    }
    return results;
  }

  collectSchemaProperties(results, namespace, parentSegments, properties, overrides) {
    for (const name of Object.keys(properties || {})) {
      const schema = properties[name];
      if (!schema || schema.hidden) continue;
      if (
        overrides !== undefined &&
        (!Object.hasOwn(overrides, name) || overrides[name] === undefined)
      )
        continue;
      const group = schema.type === "object" && schema.properties;
      const segments = parentSegments.concat(name);
      const path = [namespace].concat(segments).join(".");

      // This configuration value has no editable representation in Settings.
      if (
        !(overrides !== undefined && group) &&
        path !== "core.customFileTypes" &&
        !(path === "core.uriHandlerRegistration" && schema.type === "any")
      ) {
        results.push({
          namespace,
          path,
          title: schema.title,
          description: schema.description,
          schema,
        });
      }

      if (group && (overrides === undefined || overrides[name] != null)) {
        this.collectSchemaProperties(
          results,
          namespace,
          segments,
          schema.properties,
          overrides?.[name],
        );
      }
    }
  }

  handleSettingsString(string) {
    return string?.toLowerCase() ?? "";
  }

  generateRanks(searchText, title, description, settingName, settingItem, indexes = true) {
    const candidate = [settingName, settingItem, title].filter(Boolean).join(" ");
    const result = this.getScore(candidate, searchText, indexes);
    const descriptionResult = this.getScore(description, searchText, false);
    const descriptionScore =
      result.score > 0 ? descriptionResult.score * 0.01 : descriptionResult.score * 0.35;

    return {
      totalScore: result.score + descriptionScore,
      matchIndexes: result.matchIndexes,
    };
  }

  processRanks(ranks, query) {
    const minimumScore = lumine.config.get("settings-view.searchSettingsMinimumScore");
    const filteredRanks = ranks
      .filter((item) => item.rank.totalScore > minimumScore)
      .sort((a, b) => b.rank.totalScore - a.rank.totalScore);

    return this.renderResults(filteredRanks, query);
  }

  renderResults(filteredRanks, query) {
    const visibleRanks = scopeContext.getModifiedOnly()
      ? filteredRanks
      : filteredRanks.slice(0, MAX_RESULTS);
    const metadata = lumine.config.get("settings-view.searchSettingsMetadata");
    const unchanged =
      this.metadata === metadata &&
      this.searchResults.length === visibleRanks.length &&
      this.searchResults.every(({ setting, query: previousQuery }, index) => {
        const next = visibleRanks[index];
        return (
          previousQuery === query &&
          setting.path === next.path &&
          setting.title === next.title &&
          setting.description === next.description &&
          setting.rank?.totalScore === next.rank?.totalScore
        );
      });
    if (!unchanged) {
      const fragment = this.element.ownerDocument.createDocumentFragment();
      const next = [];
      const pattern = SearchSettingView.highlightPattern(query);
      for (const setting of visibleRanks) {
        const searchView = new SearchSettingView(setting, this.settingsView, query, pattern);
        fragment.appendChild(searchView.element);
        next.push(searchView);
      }
      const previous = this.searchResults;
      this.searchResults = next;
      this.metadata = metadata;
      this.refs.searchResults.replaceChildren(fragment);
      for (const result of previous) result.destroy();
    }

    let label = query;
    if (scopeContext.getModifiedOnly()) {
      const target = scopeContext.getTarget() === "window" ? "This window" : "Global";
      const scope = scopeContext.get() || "Default (*)";
      label = [target, scope, query].filter(Boolean).join(" · ");
    }
    if (filteredRanks.length === 0) {
      this.updateSearchState("empty", { query: label });
    } else {
      this.updateSearchState("results", {
        query: label,
        visibleCount: visibleRanks.length,
        totalCount: filteredRanks.length,
      });
    }
    return filteredRanks;
  }

  updateSearchState(state, { query = "", visibleCount = 0, totalCount = 0 } = {}) {
    this.searchState = state;
    this.refs.resultsSection.style.display = state === "results" ? "" : "none";
    // Recently-opened belongs to the landing state alone and never shares the
    // panel with a result list; `renderRecentSettings` brings it back if the
    // list has anything in it.
    this.refs.recentSection.style.display = "none";
    this.refs.clearButton.classList.toggle(
      "is-hidden",
      !this.refs.searchEditor.getBuffer().getLength(),
    );

    if (state === "initial") {
      this.renderRecentSettings();
      this.refs.searchStatus.textContent =
        "Type a setting name, description, or configuration key to begin.";
    } else if (state === "empty" && scopeContext.getModifiedOnly()) {
      this.refs.searchStatus.textContent = `No modified settings found for “${query}”.`;
    } else if (state === "empty") {
      this.refs.searchStatus.textContent = `No settings found for “${query}”. Try fewer words or another category.`;
    } else if (visibleCount < totalCount) {
      this.refs.searchStatus.textContent = `Showing the first ${visibleCount} of ${totalCount} results for “${query}”.`;
    } else {
      this.refs.searchStatus.textContent = `${totalCount} ${totalCount === 1 ? "result" : "results"} for “${query}”.`;
    }
  }

  getScore(candidate, query, recordMatchIndexes = true) {
    if (!candidate || !query) return { score: 0, matchIndexes: [] };
    const result = lumine.tools.fuzzyMatcher.match(candidate, query, { recordMatchIndexes });
    return result
      ? { score: result.score, matchIndexes: result.matchIndexes }
      : { score: 0, matchIndexes: [] };
  }
};
