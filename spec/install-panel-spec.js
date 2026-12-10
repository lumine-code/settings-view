const InstallPanel = require("../lib/install-panel");
const PackageManager = require("../lib/package-manager");
const SettingsView = require("../lib/settings-view");

let packageManager;
let panel;
let gitUrlInfo;
let catalogClient;

describe("InstallPanel", function () {
  beforeEach(function () {
    const settingsView = new SettingsView();
    packageManager = new PackageManager();
    spyOn(packageManager, "getAvatarCache").and.returnValue({ avatar() {} });
    lumine.config.set("settings-view.packageCatalogs", ["official/catalog"]);
    catalogClient = {
      load: jasmine
        .createSpy("load")
        .and.returnValue(Promise.resolve({ schemaVersion: 1, packages: [] })),
      loadAll: jasmine.createSpy("loadAll").and.returnValue(
        Promise.resolve({
          schemaVersion: 2,
          packages: [],
          lastFetch: Date.now(),
          errors: [],
        }),
      ),
      cancel: jasmine.createSpy("cancel"),
      mergeInstalledUpdates: jasmine.createSpy("mergeInstalledUpdates"),
      hydrateSource: jasmine.createSpy("hydrateSource").and.callFake((source, catalogSource) =>
        Promise.resolve({
          name: source.split("/").pop(),
          repository: source,
          catalogSources: [catalogSource ?? "external"],
        }),
      ),
    };
    spyOn(packageManager, "getCatalogClient").and.returnValue(catalogClient);
    panel = new InstallPanel(settingsView, packageManager);
  });

  it("uses one repository input for packages and themes", function () {
    expect(panel.refs.searchPackagesButton).toBeUndefined();
    expect(panel.refs.searchThemesButton).toBeUndefined();
    expect(panel.refs.installHeading.textContent).toContain("Install Packages");
    expect(panel.refs.browseHeading.textContent).toContain("Packages");
  });

  it("keeps legacy package and theme install URIs as source aliases", function () {
    expect(panel.extractQueryFromURI("lumine://config/install/package:sample-package")).toBe(
      "sample-package",
    );
    expect(panel.extractQueryFromURI("lumine://config/install/theme:sample-theme")).toBe(
      "sample-theme",
    );
  });

  it("opens a complete repository source from an install link", function () {
    const source = "https://github.com/lumine-code/jupyter-view.git#branch:master";
    const uri = `lumine://config/install?source=${encodeURIComponent(source)}`;
    expect(panel.extractQueryFromURI(uri)).toBe(source);
    spyOn(panel, "performSearch");
    panel.beforeShow({ uri });
    expect(panel.refs.searchEditor.getText()).toBe(source);
    expect(panel.performSearch).toHaveBeenCalled();
  });

  it("rejects unsafe and ambiguous install link sources", function () {
    for (const source of [
      "file:///tmp/package",
      "https://user:pass@github.com/org/repo",
      "https://127.0.0.1/org/repo",
    ]) {
      expect(
        panel.extractQueryFromURI(`lumine://config/install?source=${encodeURIComponent(source)}`),
      ).toBeNull();
    }
    expect(
      panel.extractQueryFromURI("lumine://config/install?source=org/a&source=org/b"),
    ).toBeNull();
  });

  it("adds and removes catalog repository sources", function () {
    expect(panel.refs.catalogSourcesList.children.length).toBe(1);
    expect(panel.sourceEditors.length).toBe(1);
    expect(panel.sourceEditors[0].getText()).toBe("official/catalog");
    expect(panel.refs.catalogSourcesList.querySelector("lumine-text-editor")).toBeTruthy();
    expect(panel.refs.catalogSourcesList.querySelector("button")).toHaveClass("icon-x");
    expect(
      panel.refs.catalogSourcesList.compareDocumentPosition(panel.refs.catalogEditor.element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    panel.refs.catalogEditor.setText("extra/catalog");
    panel.refs.addCatalogButton.click();

    expect(lumine.config.get("settings-view.packageCatalogs")).toEqual([
      "official/catalog",
      "extra/catalog",
    ]);
    expect(panel.refs.catalogSourcesList.children.length).toBe(2);

    panel.refs.catalogSourcesList.querySelector("button").click();
    expect(lumine.config.get("settings-view.packageCatalogs")).toEqual(["extra/catalog"]);
  });

  it("adds a catalog source when the add editor confirms with enter", function () {
    panel.refs.catalogEditor.setText("extra/catalog");
    lumine.commands.dispatch(panel.refs.catalogEditor.element, "core:confirm");

    expect(lumine.config.get("settings-view.packageCatalogs")).toEqual([
      "official/catalog",
      "extra/catalog",
    ]);
    expect(panel.refs.catalogEditor.getText()).toBe("");
  });

  it("saves edits to configured catalog sources", function () {
    const editor = panel.sourceEditors[0];
    editor.setText("updated/catalog");
    lumine.commands.dispatch(editor.element, "core:confirm");

    expect(lumine.config.get("settings-view.packageCatalogs")).toEqual(["updated/catalog"]);
  });

  it("rejects duplicate catalog sources after URL normalization", function () {
    panel.refs.catalogEditor.setText("https://github.com/official/catalog");
    panel.refs.addCatalogButton.click();

    expect(panel.refs.catalogSourceError.style.display).not.toBe("none");
    expect(panel.refs.catalogSourceErrorMessage.textContent).toContain("already configured");
    expect(lumine.config.get("settings-view.packageCatalogs")).toEqual(["official/catalog"]);
  });

  it("dismisses the catalog source error when its close button is clicked", function () {
    panel.refs.catalogEditor.setText("https://github.com/official/catalog");
    panel.refs.addCatalogButton.click();
    expect(panel.refs.catalogSourceError.style.display).not.toBe("none");

    panel.refs.catalogSourceErrorClose.click();
    expect(panel.refs.catalogSourceError.style.display).toBe("none");
  });

  it("reports catalog fetch failures as a notification", async () => {
    spyOn(lumine.notifications, "addError").and.callThrough();
    catalogClient.loadAll.and.returnValue(Promise.reject(new Error("boom")));
    panel.refs.fetchButton.click();

    await panel.catalogPromise;
    expect(lumine.notifications.addError).toHaveBeenCalled();
    const [message, options] = lumine.notifications.addError.calls.mostRecent().args;
    expect(message).toBe("Failed to load the package catalog.");
    expect(options.detail).toContain("boom");
  });

  it("restores the default catalog sources", function () {
    panel.refs.restoreDefaultsButton.click();

    expect(lumine.config.get("settings-view.packageCatalogs")).toEqual(
      lumine.config.getSchema("settings-view.packageCatalogs").default,
    );
  });

  it("does not load any catalogs just from constructing the panel", function () {
    expect(catalogClient.loadAll).not.toHaveBeenCalled();
    expect(panel.catalogFetched).toBe(false);
  });

  it("fetches the catalogs the first time the tab is shown", async () => {
    catalogClient.loadAll.calls.reset();
    panel.beforeShow();
    await panel.catalogPromise;
    expect(panel.catalogFetched).toBe(true);
    expect(catalogClient.loadAll.calls.count()).toBe(2);
    expect(catalogClient.loadAll.calls.argsFor(0)[1].cacheOnly).toBe(true);
    expect(catalogClient.loadAll.calls.mostRecent().args[1].refresh).toBe(true);
  });

  it("does not re-fetch on later shows", async () => {
    panel.beforeShow();
    await panel.catalogPromise;
    expect(panel.catalogFetched).toBe(true);
    catalogClient.loadAll.calls.reset();
    panel.beforeShow();
    expect(catalogClient.loadAll).not.toHaveBeenCalled();
  });

  it("downloads the catalogs without the cache when fetch is clicked", function () {
    catalogClient.loadAll.calls.reset();
    panel.refs.fetchButton.click();
    expect(catalogClient.loadAll.calls.mostRecent().args[0]).toEqual(["official/catalog"]);
    expect(catalogClient.loadAll.calls.mostRecent().args[1].refresh).toBe(true);
  });

  it("feeds only completed network catalog loads into the shared update state", async function () {
    packageManager.mergeCatalogUpdates = jasmine.createSpy("mergeCatalogUpdates");
    const packages = [
      { name: "sample-package", repository: "owner/package", installSource: "owner/package" },
    ];
    catalogClient.loadAll.and.returnValue(
      Promise.resolve({ schemaVersion: 2, packages, errors: [], cached: false }),
    );

    await panel.loadCatalog({ refresh: true });
    expect(packageManager.mergeCatalogUpdates).toHaveBeenCalledWith(packages);

    packageManager.mergeCatalogUpdates.calls.reset();
    catalogClient.loadAll.and.returnValue(
      Promise.resolve({ schemaVersion: 2, packages, errors: [], cached: true }),
    );
    await panel.loadCatalog({ cacheOnly: true });
    expect(packageManager.mergeCatalogUpdates).not.toHaveBeenCalled();

    catalogClient.loadAll.and.returnValue(
      Promise.resolve({ schemaVersion: 2, packages, errors: [], cancelled: true }),
    );
    await panel.loadCatalog({ refresh: true });
    expect(packageManager.mergeCatalogUpdates).not.toHaveBeenCalled();
  });

  it("auto-downloads the catalogs on the first search if never fetched", function () {
    expect(panel.catalogFetched).toBe(false);
    catalogClient.loadAll.calls.reset();

    panel.refs.searchEditor.setText("something");
    panel.performSearch();

    expect(panel.catalogFetched).toBe(true);
    expect(catalogClient.loadAll).toHaveBeenCalled();
  });

  it("does not auto-download again once the catalogs have been fetched", function () {
    panel.refs.fetchButton.click();
    expect(panel.catalogFetched).toBe(true);
    catalogClient.loadAll.calls.reset();

    panel.refs.searchEditor.setText("something");
    panel.performSearch();

    expect(catalogClient.loadAll).not.toHaveBeenCalled();
  });

  it("aggregates catalogs in order and dedupes packages by repository", async () => {
    catalogClient.loadAll.and.returnValue(
      Promise.resolve({
        schemaVersion: 2,
        packages: [
          {
            name: "shared",
            description: "first/catalog",
            repository: "owner/shared",
            installSource: "owner/shared",
          },
          {
            name: "second-only",
            repository: "owner/second-only",
            installSource: "owner/second-only",
          },
        ],
        errors: [],
      }),
    );
    lumine.config.set("settings-view.packageCatalogs", ["first/catalog", "second/catalog"]);
    panel.refs.fetchButton.click();

    await panel.catalogPromise;
    // The same repository from both catalogs is deduped; the first wins.
    expect(panel.catalogPackages.map(({ name }) => name)).toEqual(["shared", "second-only"]);
    expect(panel.catalogPackages[0].description).toBe("first/catalog");
  });

  it("keeps same-named packages from different repositories", async () => {
    catalogClient.loadAll.and.returnValue(
      Promise.resolve({
        schemaVersion: 2,
        packages: [
          { name: "twin", repository: "author-one/twin", installSource: "author-one/twin" },
          { name: "twin", repository: "author-two/twin", installSource: "author-two/twin" },
        ],
        errors: [],
      }),
    );
    panel.refs.fetchButton.click();

    await panel.catalogPromise;
    expect(panel.catalogPackages.map(({ repository }) => repository)).toEqual([
      "author-one/twin",
      "author-two/twin",
    ]);
  });

  it("erases the current catalog list when a fetch starts, then loads incrementally", async () => {
    panel.catalogPackages = [
      { name: "old-package", repository: "owner/old", installSource: "owner/old" },
    ];
    panel.renderBrowseList();
    expect(panel.refs.browseContainer.querySelectorAll(".package-card").length).toBe(1);

    let listAtFetchStart = null;
    catalogClient.loadAll.and.callFake((sources, opts) => {
      // The old list is erased before any records arrive.
      listAtFetchStart = panel.catalogPackages.slice();
      opts.onRecord({ name: "new-1", repository: "owner/new-1", installSource: "owner/new-1" });
      return Promise.resolve({
        schemaVersion: 2,
        packages: [
          { name: "new-1", repository: "owner/new-1", installSource: "owner/new-1" },
          { name: "new-2", repository: "owner/new-2", installSource: "owner/new-2" },
        ],
        errors: [],
      });
    });

    panel.refs.fetchButton.click();

    await panel.catalogPromise;
    expect(listAtFetchStart).toEqual([]);
    expect(panel.catalogPackages.map(({ name }) => name)).toEqual(["new-1", "new-2"]);
  });

  it("reuses cards across a filter switch instead of rebuilding them", async function () {
    panel.catalogPackages = [
      { name: "pkg-a", repository: "owner/pkg-a", installSource: "owner/pkg-a" },
      {
        name: "theme-b",
        repository: "owner/theme-b",
        installSource: "owner/theme-b",
        theme: "syntax",
      },
      { name: "pkg-c", repository: "owner/pkg-c", installSource: "owner/pkg-c" },
    ];

    panel.filterType = "all";
    await panel.renderBrowseList();
    const cardByName = {};
    for (const card of panel.browsePackageCards) cardByName[card.pack.name] = card;
    expect(Object.keys(cardByName).sort()).toEqual(["pkg-a", "pkg-c", "theme-b"]);

    // Switching to Packages drops the theme card but reuses the exact same card
    // instances for the packages that remain.
    panel.filterType = "packages";
    await panel.renderBrowseList();
    expect(panel.browsePackageCards.map((card) => card.pack.name).sort()).toEqual([
      "pkg-a",
      "pkg-c",
    ]);
    expect(panel.browsePackageCards.find((card) => card.pack.name === "pkg-a")).toBe(
      cardByName["pkg-a"],
    );
    expect(panel.browsePackageCards.find((card) => card.pack.name === "pkg-c")).toBe(
      cardByName["pkg-c"],
    );
  });

  it("searches all hydrated records but renders at most 50 cards per page", async function () {
    panel.catalogPackages = Array.from({ length: 1000 }, (_value, index) => ({
      name: `package-${String(index).padStart(4, "0")}`,
      repository: `owner/package-${index}`,
      installSource: `owner/package-${index}`,
      engines: { lumine: "*" },
    }));
    const rendering = panel.renderBrowseList();
    expect(panel.browsePackageCards.length).toBe(50);
    await rendering;

    expect(panel.browsePackageCards.length).toBe(50);
    expect(panel.refs.browseContainer.querySelectorAll(".package-card").length).toBe(50);
    expect(panel.refs.pageStatus.textContent).toContain("1000 result(s)");

    const scrollIntoView = spyOn(panel.refs.browseContainer, "scrollIntoView");
    await panel.nextPage();
    expect(panel.page).toBe(2);
    expect(panel.browsePackageCards.length).toBe(50);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });

    scrollIntoView.calls.reset();
    await panel.previousPage();
    expect(panel.page).toBe(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  });

  it("marks progressively available search results as incomplete while indexing", function () {
    panel.catalogPackages = [
      {
        name: "sample-package",
        repository: "owner/sample-package",
        originKey: "github.com/owner/sample-package",
        status: "ready",
      },
    ];
    panel.catalogIndexing = true;

    panel.renderIncompleteSearch("sample");

    expect(panel.searchPackages.map(({ name }) => name)).toEqual(["sample-package"]);
    expect(panel.refs.resultsContainer.querySelectorAll(".package-card").length).toBe(1);
    expect(panel.refs.searchMessage.textContent).toContain("incomplete");
  });

  describe("results from several catalogs", function () {
    beforeEach(function () {
      panel.catalogPackages = [
        {
          name: "shared",
          repository: "owner/shared",
          installSource: "owner/shared",
          catalogSources: ["owner/catalog"],
          catalogSelectors: [
            { catalogSource: "owner/catalog", selector: { type: "latest", value: null } },
          ],
        },
        // The same repository listed again by a second catalog, under a
        // different name: identity is the origin, so this is one package.
        {
          name: "shared-fork",
          repository: "https://github.com/owner/shared",
          installSource: "owner/shared",
          catalogSources: ["other/catalog"],
          catalogSelectors: [
            { catalogSource: "other/catalog", selector: { type: "latest", value: null } },
          ],
        },
      ];
      panel.catalogPromise = Promise.resolve({ schemaVersion: 1, packages: panel.catalogPackages });
    });

    it("shows one card per repository and records every catalog that lists it", async () => {
      const results = await panel.search("shared");
      expect(results.map(({ name }) => name)).toEqual(["shared"]);
      expect(results[0].catalogSources).toEqual(["owner/catalog", "other/catalog"]);
      expect(panel.refs.resultsContainer.querySelectorAll(".package-card").length).toBe(1);
    });
  });

  describe("searching packages", () =>
    it("does not query the package registry", async () => {
      await panel.search("first");
      expect(panel.refs.searchMessage.textContent).toContain("owner/repo");
    }));

  it("searches catalog metadata and preserves the repository install source", async () => {
    panel.catalogPackages = [
      {
        name: "sample-package",
        description: "Useful sample tools",
        keywords: ["example"],
        repository: "owner/sample-package",
        installSource: "owner/sample-package@2.1.0",
      },
    ];
    panel.catalogPromise = Promise.resolve({ schemaVersion: 1, packages: panel.catalogPackages });

    const results = await panel.search("sample");
    expect(results.length).toBe(1);
    expect(results[0].installSource).toBe("owner/sample-package@2.1.0");
    expect(panel.refs.resultsContainer.querySelectorAll(".package-card").length).toBe(1);
  });

  it("renders every search result card together", async () => {
    panel.catalogPackages = Array.from({ length: 6 }, (_value, index) => ({
      name: `sample-package-${index}`,
      repository: `owner/sample-package-${index}`,
      installSource: `owner/sample-package-${index}`,
    }));
    panel.catalogPromise = Promise.resolve({ schemaVersion: 1, packages: panel.catalogPackages });

    const results = await panel.search("sample");

    expect(results).toHaveLength(6);
    expect(panel.refs.resultsContainer.querySelectorAll(".package-card").length).toBe(6);
  });

  it("matches by name and keywords but not by description text", async () => {
    panel.catalogPackages = [
      {
        name: "seti-ui",
        description: "An icon-rich UI theme",
        keywords: ["ui", "dark"],
        repository: "owner/seti-ui",
        installSource: "owner/seti-ui",
        theme: "ui",
      },
      {
        name: "seti-syntax",
        description: "A dark syntax theme to pair with Seti UI",
        keywords: ["syntax", "dark"],
        repository: "owner/seti-syntax",
        installSource: "owner/seti-syntax",
        theme: "syntax",
      },
    ];
    panel.catalogPromise = Promise.resolve({ schemaVersion: 1, packages: panel.catalogPackages });

    const results = await panel.search("ui");
    // seti-syntax only mentions "UI" in its description and must not match.
    expect(results.map(({ name }) => name)).toEqual(["seti-ui"]);
  });

  it("filters search results by package and theme", async () => {
    panel.catalogPackages = [
      {
        name: "sample-package",
        description: "Useful sample tools",
        repository: "owner/sample-package",
        installSource: "owner/sample-package",
      },
      {
        name: "sample-theme",
        description: "A colorful sample",
        repository: "owner/sample-theme",
        installSource: "owner/sample-theme",
        theme: "ui",
      },
    ];
    panel.catalogPromise = Promise.resolve({ schemaVersion: 1, packages: panel.catalogPackages });

    panel.filterType = "themes";
    let results = await panel.search("sample");
    expect(results.map(({ name }) => name)).toEqual(["sample-theme"]);

    panel.filterType = "packages";
    results = await panel.search("sample");
    expect(results.map(({ name }) => name)).toEqual(["sample-package"]);
  });

  it("browses all catalog packages matching the active filter", function () {
    panel.catalogPackages = [
      {
        name: "browse-package",
        repository: "owner/browse-package",
        installSource: "owner/browse-package",
      },
      {
        name: "browse-theme",
        repository: "owner/browse-theme",
        installSource: "owner/browse-theme",
        theme: "ui",
      },
    ];

    panel.renderBrowseList();
    expect(panel.browsePackageCards.length).toBe(2);

    panel.setFilterType("themes");
    expect(panel.refs.filterThemesButton).toHaveClass("selected");
    expect(panel.refs.filterAllButton).not.toHaveClass("selected");
    expect(panel.browsePackageCards.length).toBe(1);
    expect(panel.browsePackageCards[0].pack.name).toBe("browse-theme");
  });

  it("puts featured packages first only in the empty browse list and before pagination", async function () {
    panel.pageSize = 2;
    panel.catalogPackages = [
      { name: "alpha", repository: "owner/alpha", installSource: "owner/alpha" },
      {
        name: "zulu",
        repository: "owner/zulu",
        installSource: "owner/zulu",
        featured: true,
      },
      {
        name: "bravo",
        repository: "owner/bravo",
        installSource: "owner/bravo",
        featured: true,
      },
    ];

    await panel.renderBrowseList();
    expect(panel.browsePackageCards.map(({ pack }) => pack.name)).toEqual(["bravo", "zulu"]);

    await panel.nextPage();
    expect(panel.browsePackageCards.map(({ pack }) => pack.name)).toEqual(["alpha"]);

    panel.catalogPackages[0].keywords = ["match"];
    panel.catalogPackages[1].keywords = ["match"];
    expect(panel.scoreCatalog("match").map(({ name }) => name)).toEqual(["alpha", "zulu"]);
  });

  it("hides the browse area while a search query is active", function () {
    panel.catalogPromise = Promise.resolve({ schemaVersion: 1, packages: [] });
    panel.refs.searchEditor.setText("sample");
    panel.performSearch();
    expect(panel.refs.browseArea.style.display).toBe("none");

    panel.refs.searchEditor.setText("");
    panel.performSearch();
    expect(panel.refs.browseArea.style.display).toBe("");
  });

  describe("searching git packages", function () {
    beforeEach(() => {
      return spyOn(panel, "showGitInstallPackageCard").and.callThrough();
    });

    it("shows a git installation card with git specific info for ssh URLs", function () {
      const query = "git@github.com:user/repo.git";
      panel.performSearchForQuery(query);
      const args = panel.showGitInstallPackageCard.calls.argsFor(0)[0];
      expect(args.name).toEqual(query);
      expect(args.gitUrlInfo).toBeTruthy();
    });

    it("shows a git installation card with git specific info for https URLs", function () {
      const query = "https://github.com/user/repo.git";
      panel.performSearchForQuery(query);
      const args = panel.showGitInstallPackageCard.calls.argsFor(0)[0];
      expect(args.name).toEqual(query);
      expect(args.gitUrlInfo).toBeTruthy();
    });

    it("shows a git installation card with git specific info for shortcut URLs", function () {
      const query = "user/repo";
      panel.performSearchForQuery(query);
      const args = panel.showGitInstallPackageCard.calls.argsFor(0)[0];
      expect(args.name).toEqual(query);
      expect(args.gitUrlInfo).toBeTruthy();
    });

    it("keeps a version selector in the install source, not just the repository", function () {
      const query = "asiloisad/community-invert-colors@0.4.0";
      panel.performSearchForQuery(query);
      const args = panel.showGitInstallPackageCard.calls.argsFor(0)[0];
      expect(args.name).toEqual(query);
      expect(args.installSource).toEqual(query);
      expect(args.repository).toEqual("asiloisad/community-invert-colors");
    });

    it("doesn't show a git installation card for normal packages", async () => {
      const query = "this-package-is-so-normal";
      await panel.performSearchForQuery(query);
      expect(panel.showGitInstallPackageCard).not.toHaveBeenCalled();
      expect(panel.refs.searchMessage.textContent).toContain("owner/repo");
    });

    describe("when a package with the same gitUrlInfo property is installed", function () {
      beforeEach(function () {
        gitUrlInfo = jasmine.createSpy("gitUrlInfo");
        return panel.showGitInstallPackageCard({ gitUrlInfo: gitUrlInfo });
      });

      it("replaces the package card with the newly installed pack object", function () {
        const newPack = { gitUrlInfo: gitUrlInfo };
        spyOn(panel, "updateGitPackageCard");
        packageManager.emitter.emit("package-installed", { pack: newPack });
        expect(panel.updateGitPackageCard).toHaveBeenCalledWith(newPack);
      });
    });
  });
});

describe("InstallPanel catalog refresh", function () {
  const firstSource = "https://first.example/index.json";
  const secondSource = "https://second.example/index.json";
  let manager;
  let client;
  let views;
  let requests;

  function snapshot(name) {
    const repository = `owner/${name}`;
    const sha = "1".repeat(40);
    return {
      source: repository,
      resolvedSha: sha,
      selectedRef: { type: "default", value: "main" },
      refs: { defaultBranch: "main", headSha: sha, tags: [] },
      metadata: { name, version: "1.0.0", repository, engines: { lumine: "*" } },
    };
  }

  async function openInstallPanel() {
    const view = new SettingsView({ packageManager: manager, activePanel: { name: "Install" } });
    views.push(view);
    await conditionPromise(() => view.panelsByName.Install != null);
    return view;
  }

  function startRefresh(installPanel) {
    installPanel.refs.fetchButton.click();
    return installPanel.catalogPromise;
  }

  beforeEach(function () {
    manager = new PackageManager();
    spyOn(manager, "getAvatarCache").and.returnValue({ avatar() {} });
    spyOn(manager, "runCatalogGit").and.throwError("Unexpected catalogue Git command");
    spyOn(manager, "mergeCatalogUpdates").and.callThrough();
    client = manager.getCatalogClient();
    let cache = null;
    client.storage = {
      getItem: () => cache,
      setItem: (_key, value) => (cache = value),
    };
    views = [];
    requests = [];
    client.fetchImpl = (url, { signal }) => {
      expect([firstSource, secondSource]).toContain(url);
      return new Promise((resolve) => {
        requests.push({
          url,
          signal,
          reply: (name) =>
            resolve({
              status: 200,
              text: async () => JSON.stringify(name ? [snapshot(name)] : []),
            }),
        });
      });
    };
  });

  afterEach(async function () {
    await Promise.all(views.map((view) => view.destroy()));
    requests.forEach((request) => request.reply());
    expect(manager.runCatalogGit).not.toHaveBeenCalled();
  });

  async function seedCatalog(source, name) {
    const seed = client.loadAll([source], { refresh: true });
    const index = requests.length;
    await conditionPromise(() => requests.length > index);
    requests[index].reply(name);
    await seed;
  }

  it("uses the new source cache and stops the refresh for the old sources", async () => {
    await seedCatalog(secondSource, "sample-current");
    lumine.config.set("settings-view.packageCatalogs", [firstSource]);
    const view = await openInstallPanel();
    const installPanel = view.panelsByName.Install;
    await conditionPromise(() => requests.length === 2);
    const oldRequest = requests[1];
    expect(oldRequest.url).toBe(firstSource);
    const oldRefresh = installPanel.catalogPromise;

    installPanel.refs.searchEditor.setText("sample");
    lumine.commands.dispatch(installPanel.refs.searchEditor.element, "core:confirm");
    expect(installPanel.refs.searchMessage.textContent).toContain("incomplete");

    lumine.config.set("settings-view.packageCatalogs", [secondSource]);
    await installPanel.catalogPromise;
    await new Promise((resolve) => setImmediate(resolve));
    expect(oldRequest.signal.aborted).toBe(true);
    expect(installPanel.catalogIndexing).toBe(false);
    expect(installPanel.refs.fetchButton).not.toHaveClass("is-checking");
    expect(installPanel.refs.cancelFetchButton.style.display).toBe("none");
    expect(installPanel.searchPackages.map(({ name }) => name)).toEqual(["sample-current"]);
    expect(installPanel.refs.resultsContainer.textContent).toContain("sample-current");

    // Let a transport that ignores abort finish after the source change.
    oldRequest.reply("sample-obsolete");
    await oldRefresh;
    expect(client.readCache().catalogSources).toEqual([secondSource]);
    expect(Object.values(client.readCache().packages).map(({ name }) => name)).toEqual([
      "sample-current",
    ]);
    expect(installPanel.searchPackages.map(({ name }) => name)).toEqual(["sample-current"]);
    expect(manager.mergeCatalogUpdates).not.toHaveBeenCalled();
  });

  it("clears package cards when a directly configured source is invalid", async () => {
    await seedCatalog(firstSource, "sample-obsolete");
    lumine.config.set("settings-view.packageCatalogs", [firstSource]);
    const view = await openInstallPanel();
    const installPanel = view.panelsByName.Install;
    await conditionPromise(() =>
      installPanel.refs.browseContainer.textContent.includes("sample-obsolete"),
    );

    lumine.config.set("settings-view.packageCatalogs", ["http://first.example/index.json"]);
    await installPanel.catalogPromise;
    await new Promise((resolve) => setImmediate(resolve));
    expect(installPanel.catalogPackages).toEqual([]);
    expect(installPanel.refs.browseContainer.textContent).not.toContain("sample-obsolete");
    expect(installPanel.refs.catalogProgress.textContent).toBe("");
    expect(client.readCache().catalogSources).toEqual([firstSource]);
    expect(requests.length).toBe(1);
  });

  it("does not start a refresh from a first-show cache read superseded by a source change", async () => {
    lumine.config.set("settings-view.packageCatalogs", [firstSource]);
    let releaseRead;
    const pendingRead = new Promise((resolve) => (releaseRead = resolve));
    const loadAll = client.loadAll.bind(client);
    spyOn(client, "loadAll").and.callFake(async (sources, options) => {
      const catalog = await loadAll(sources, options);
      if (options.cacheOnly && sources.includes(firstSource)) await pendingRead;
      return catalog;
    });
    const installPanel = (await openInstallPanel()).panelsByName.Install;
    const initial = installPanel.catalogPromise;

    lumine.config.set("settings-view.packageCatalogs", [secondSource]);
    await installPanel.catalogPromise;
    let finished = false;
    const completion = initial.then(() => (finished = true));
    releaseRead();
    await conditionPromise(() => finished || requests.length > 0);

    expect(client.loadAll.calls.allArgs().map(([sources]) => sources)).toEqual([
      [firstSource],
      [secondSource],
    ]);
    expect(requests.length).toBe(0);
    requests.forEach((request) => request.reply());
    await completion;
  });

  it("abandons its pending refresh when the Settings view is closed", async () => {
    lumine.config.set("settings-view.packageCatalogs", [firstSource]);
    await seedCatalog(firstSource, "sample-cached");
    const view = await openInstallPanel();
    const installPanel = view.panelsByName.Install;
    await installPanel.catalogPromise;

    const refresh = startRefresh(installPanel);
    await conditionPromise(() => requests.length === 2);
    const request = requests[1];
    await view.destroy();
    expect(request.signal.aborted).toBe(true);
    request.reply("sample-abandoned");
    await refresh;

    expect(Object.values(client.readCache().packages).map(({ name }) => name)).toEqual([
      "sample-cached",
    ]);
    expect(manager.mergeCatalogUpdates).not.toHaveBeenCalled();
  });

  it("keeps previously downloaded packages when the user cancels a refresh", async () => {
    lumine.config.set("settings-view.packageCatalogs", [firstSource]);
    await seedCatalog(firstSource, "sample-cached");
    const view = await openInstallPanel();
    const installPanel = view.panelsByName.Install;
    await installPanel.catalogPromise;

    const refresh = startRefresh(installPanel);
    await conditionPromise(() => requests.length === 2);
    const request = requests[1];
    installPanel.refs.cancelFetchButton.click();
    expect(request.signal.aborted).toBe(true);
    request.reply("sample-too-late");
    await refresh;

    expect(installPanel.refs.catalogProgress.textContent).toContain("cancelled");
    expect(installPanel.refs.cancelFetchButton.style.display).toBe("none");
    expect(installPanel.catalogPackages.map(({ name }) => name)).toEqual(["sample-cached"]);
    expect(client.readCache().cancelled).toBe(true);
    expect(manager.mergeCatalogUpdates).not.toHaveBeenCalled();
  });

  it("lets each view own its refresh when they share the PackageManager", async () => {
    lumine.config.set("settings-view.packageCatalogs", [firstSource]);
    await seedCatalog(firstSource, "sample-cached");
    const firstView = await openInstallPanel();
    const secondView = await openInstallPanel();
    const firstPanel = firstView.panelsByName.Install;
    const secondPanel = secondView.panelsByName.Install;
    await Promise.all([firstPanel.catalogPromise, secondPanel.catalogPromise]);

    const firstRefresh = startRefresh(firstPanel);
    await conditionPromise(() => requests.length === 2);
    const secondRefresh = startRefresh(secondPanel);
    await conditionPromise(() => requests.length === 3);
    const [, firstRequest, secondRequest] = requests;

    expect(firstRequest.signal.aborted).toBe(false);
    await firstView.destroy();
    expect(firstRequest.signal.aborted).toBe(true);
    expect(secondRequest.signal.aborted).toBe(false);
    secondRequest.reply("sample-current");
    await secondRefresh;
    firstRequest.reply("sample-obsolete");
    await firstRefresh;

    expect(Object.values(client.readCache().packages).map(({ name }) => name)).toEqual([
      "sample-current",
    ]);
    expect(secondPanel.catalogPackages.map(({ name }) => name)).toEqual(["sample-current"]);
    expect(manager.mergeCatalogUpdates.calls.count()).toBe(1);
  });
});
