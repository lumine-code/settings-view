const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const InstallPanel = require("../../lib/install-panel");
const PackageManager = require("../../lib/package-manager");
const SettingsView = require("../../lib/settings-view");

let packageManager;
let panel;
let gitUrlInfo;
let catalogClient;

describe("InstallPanel", function () {
  beforeEach(function (testContext) {
    const settingsView = new SettingsView();
    packageManager = new PackageManager();
    const getAvatarCacheResult = { avatar() {} };
    testContext.mock.method(packageManager, "getAvatarCache", () => getAvatarCacheResult);
    lumine.config.set("settings-view.packageCatalogs", ["official/catalog"]);
    catalogClient = {
      load: testContext.mock.fn(() => Promise.resolve({ schemaVersion: 1, packages: [] })),
      loadAll: testContext.mock.fn(() =>
        Promise.resolve({
          schemaVersion: 2,
          packages: [],
          lastFetch: Date.now(),
          errors: [],
        }),
      ),
      cancel: testContext.mock.fn(),
      mergeInstalledUpdates: testContext.mock.fn(),
      hydrateSource: testContext.mock.fn((source, catalogSource) =>
        Promise.resolve({
          name: source.split("/").pop(),
          repository: source,
          catalogSources: [catalogSource ?? "external"],
        }),
      ),
    };
    const getCatalogClientResult = catalogClient;
    testContext.mock.method(packageManager, "getCatalogClient", () => getCatalogClientResult);
    panel = new InstallPanel(settingsView, packageManager);
  });

  it("uses one repository input for packages and themes", function () {
    assert.equal(panel.refs.searchPackagesButton, undefined);
    assert.equal(panel.refs.searchThemesButton, undefined);
    assert.ok(panel.refs.installHeading.textContent.includes("Install Packages"));
    assert.ok(panel.refs.browseHeading.textContent.includes("Packages"));
  });

  it("keeps legacy package and theme install URIs as source aliases", function () {
    assert.equal(
      panel.extractQueryFromURI("lumine://config/install/package:sample-package"),
      "sample-package",
    );
    assert.equal(
      panel.extractQueryFromURI("lumine://config/install/theme:sample-theme"),
      "sample-theme",
    );
  });

  it("opens a complete repository source from an install link", function (testContext) {
    const source = "https://github.com/lumine-code/jupyter-view.git#branch:master";
    const uri = `lumine://config/install?source=${encodeURIComponent(source)}`;
    assert.equal(panel.extractQueryFromURI(uri), source);
    testContext.mock.method(panel, "performSearch", () => {});
    panel.beforeShow({ uri });
    assert.equal(panel.refs.searchEditor.getText(), source);
    assert.ok(panel.performSearch.mock.callCount() > 0);
  });

  it("rejects unsafe and ambiguous install link sources", function () {
    for (const source of [
      "file:///tmp/package",
      "https://user:pass@github.com/org/repo",
      "https://127.0.0.1/org/repo",
    ]) {
      assert.equal(
        panel.extractQueryFromURI(`lumine://config/install?source=${encodeURIComponent(source)}`),
        null,
      );
    }
    assert.equal(
      panel.extractQueryFromURI("lumine://config/install?source=org/a&source=org/b"),
      null,
    );
  });

  it("adds and removes catalog repository sources", function () {
    assert.equal(panel.refs.catalogSourcesList.children.length, 1);
    assert.equal(panel.sourceEditors.length, 1);
    assert.equal(panel.sourceEditors[0].getText(), "official/catalog");
    assert.ok(panel.refs.catalogSourcesList.querySelector("lumine-text-editor"));
    assert.ok(panel.refs.catalogSourcesList.querySelector("button").classList.contains("icon-x"));
    assert.ok(
      panel.refs.catalogSourcesList.compareDocumentPosition(panel.refs.catalogEditor.element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    );
    panel.refs.catalogEditor.setText("extra/catalog");
    panel.refs.addCatalogButton.click();

    assert.deepEqual(lumine.config.get("settings-view.packageCatalogs"), [
      "official/catalog",
      "extra/catalog",
    ]);
    assert.equal(panel.refs.catalogSourcesList.children.length, 2);

    panel.refs.catalogSourcesList.querySelector("button").click();
    assert.deepEqual(lumine.config.get("settings-view.packageCatalogs"), ["extra/catalog"]);
  });

  it("adds a catalog source when the add editor confirms with enter", function () {
    panel.refs.catalogEditor.setText("extra/catalog");
    lumine.commands.dispatch(panel.refs.catalogEditor.element, "core:confirm");

    assert.deepEqual(lumine.config.get("settings-view.packageCatalogs"), [
      "official/catalog",
      "extra/catalog",
    ]);
    assert.equal(panel.refs.catalogEditor.getText(), "");
  });

  it("saves edits to configured catalog sources", function () {
    const editor = panel.sourceEditors[0];
    editor.setText("updated/catalog");
    lumine.commands.dispatch(editor.element, "core:confirm");

    assert.deepEqual(lumine.config.get("settings-view.packageCatalogs"), ["updated/catalog"]);
  });

  it("rejects duplicate catalog sources after URL normalization", function () {
    panel.refs.catalogEditor.setText("https://github.com/official/catalog");
    panel.refs.addCatalogButton.click();

    assert.notEqual(panel.refs.catalogSourceError.style.display, "none");
    assert.ok(panel.refs.catalogSourceErrorMessage.textContent.includes("already configured"));
    assert.deepEqual(lumine.config.get("settings-view.packageCatalogs"), ["official/catalog"]);
  });

  it("dismisses the catalog source error when its close button is clicked", function () {
    panel.refs.catalogEditor.setText("https://github.com/official/catalog");
    panel.refs.addCatalogButton.click();
    assert.notEqual(panel.refs.catalogSourceError.style.display, "none");

    panel.refs.catalogSourceErrorClose.click();
    assert.equal(panel.refs.catalogSourceError.style.display, "none");
  });

  it("reports catalog fetch failures as a notification", async (testContext) => {
    testContext.mock.method(lumine.notifications, "addError");
    const mockResult = Promise.reject(new Error("boom"));
    catalogClient.loadAll.mock.mockImplementation(() => mockResult);
    panel.refs.fetchButton.click();

    await panel.catalogPromise;
    assert.ok(lumine.notifications.addError.mock.callCount() > 0);
    const [message, options] = lumine.notifications.addError.mock.calls.at(-1).arguments;
    assert.equal(message, "Failed to load the package catalog.");
    assert.ok(options.detail.includes("boom"));
  });

  it("restores the default catalog sources", function () {
    panel.refs.restoreDefaultsButton.click();

    assert.deepEqual(
      lumine.config.get("settings-view.packageCatalogs"),
      lumine.config.getSchema("settings-view.packageCatalogs").default,
    );
  });

  it("does not load any catalogs just from constructing the panel", function () {
    assert.equal(catalogClient.loadAll.mock.callCount(), 0);
    assert.equal(panel.catalogFetched, false);
  });

  it("fetches the catalogs the first time the tab is shown", async () => {
    catalogClient.loadAll.mock.resetCalls();
    panel.beforeShow();
    await panel.catalogPromise;
    assert.equal(panel.catalogFetched, true);
    assert.equal(catalogClient.loadAll.mock.callCount(), 2);
    assert.equal(catalogClient.loadAll.mock.calls[0].arguments[1].cacheOnly, true);
    assert.equal(catalogClient.loadAll.mock.calls.at(-1).arguments[1].refresh, true);
  });

  it("does not re-fetch on later shows", async () => {
    panel.beforeShow();
    await panel.catalogPromise;
    assert.equal(panel.catalogFetched, true);
    catalogClient.loadAll.mock.resetCalls();
    panel.beforeShow();
    assert.equal(catalogClient.loadAll.mock.callCount(), 0);
  });

  it("downloads the catalogs without the cache when fetch is clicked", function () {
    catalogClient.loadAll.mock.resetCalls();
    panel.refs.fetchButton.click();
    assert.deepEqual(catalogClient.loadAll.mock.calls.at(-1).arguments[0], ["official/catalog"]);
    assert.equal(catalogClient.loadAll.mock.calls.at(-1).arguments[1].refresh, true);
  });

  it("feeds only completed network catalog loads into the shared update state", async function (testContext) {
    packageManager.mergeCatalogUpdates = testContext.mock.fn();
    const packages = [
      { name: "sample-package", repository: "owner/package", installSource: "owner/package" },
    ];
    const mockResult2 = Promise.resolve({ schemaVersion: 2, packages, errors: [], cached: false });
    catalogClient.loadAll.mock.mockImplementation(() => mockResult2);

    await panel.loadCatalog({ refresh: true });
    assert.ok(
      packageManager.mergeCatalogUpdates.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, [packages]),
      ),
    );

    packageManager.mergeCatalogUpdates.mock.resetCalls();
    const mockResult3 = Promise.resolve({ schemaVersion: 2, packages, errors: [], cached: true });
    catalogClient.loadAll.mock.mockImplementation(() => mockResult3);
    await panel.loadCatalog({ cacheOnly: true });
    assert.equal(packageManager.mergeCatalogUpdates.mock.callCount(), 0);

    const mockResult4 = Promise.resolve({
      schemaVersion: 2,
      packages,
      errors: [],
      cancelled: true,
    });
    catalogClient.loadAll.mock.mockImplementation(() => mockResult4);
    await panel.loadCatalog({ refresh: true });
    assert.equal(packageManager.mergeCatalogUpdates.mock.callCount(), 0);
  });

  it("auto-downloads the catalogs on the first search if never fetched", function () {
    assert.equal(panel.catalogFetched, false);
    catalogClient.loadAll.mock.resetCalls();

    panel.refs.searchEditor.setText("something");
    panel.performSearch();

    assert.equal(panel.catalogFetched, true);
    assert.ok(catalogClient.loadAll.mock.callCount() > 0);
  });

  it("does not auto-download again once the catalogs have been fetched", function () {
    panel.refs.fetchButton.click();
    assert.equal(panel.catalogFetched, true);
    catalogClient.loadAll.mock.resetCalls();

    panel.refs.searchEditor.setText("something");
    panel.performSearch();

    assert.equal(catalogClient.loadAll.mock.callCount(), 0);
  });

  it("aggregates catalogs in order and dedupes packages by repository", async () => {
    const mockResult5 = Promise.resolve({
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
    });
    catalogClient.loadAll.mock.mockImplementation(() => mockResult5);
    lumine.config.set("settings-view.packageCatalogs", ["first/catalog", "second/catalog"]);
    panel.refs.fetchButton.click();

    await panel.catalogPromise;
    // The same repository from both catalogs is deduped; the first wins.
    assert.deepEqual(
      panel.catalogPackages.map(({ name }) => name),
      ["shared", "second-only"],
    );
    assert.equal(panel.catalogPackages[0].description, "first/catalog");
  });

  it("keeps same-named packages from different repositories", async () => {
    const mockResult6 = Promise.resolve({
      schemaVersion: 2,
      packages: [
        { name: "twin", repository: "author-one/twin", installSource: "author-one/twin" },
        { name: "twin", repository: "author-two/twin", installSource: "author-two/twin" },
      ],
      errors: [],
    });
    catalogClient.loadAll.mock.mockImplementation(() => mockResult6);
    panel.refs.fetchButton.click();

    await panel.catalogPromise;
    assert.deepEqual(
      panel.catalogPackages.map(({ repository }) => repository),
      ["author-one/twin", "author-two/twin"],
    );
  });

  it("erases the current catalog list when a fetch starts, then loads incrementally", async () => {
    panel.catalogPackages = [
      { name: "old-package", repository: "owner/old", installSource: "owner/old" },
    ];
    panel.renderBrowseList();
    assert.equal(panel.refs.browseContainer.querySelectorAll(".package-card").length, 1);

    let listAtFetchStart = null;
    catalogClient.loadAll.mock.mockImplementation((sources, opts) => {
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
    assert.deepEqual(listAtFetchStart, []);
    assert.deepEqual(
      panel.catalogPackages.map(({ name }) => name),
      ["new-1", "new-2"],
    );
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
    assert.deepEqual(Object.keys(cardByName).sort(), ["pkg-a", "pkg-c", "theme-b"]);

    // Switching to Packages drops the theme card but reuses the exact same card
    // instances for the packages that remain.
    panel.filterType = "packages";
    await panel.renderBrowseList();
    assert.deepEqual(panel.browsePackageCards.map((card) => card.pack.name).sort(), [
      "pkg-a",
      "pkg-c",
    ]);
    assert.equal(
      panel.browsePackageCards.find((card) => card.pack.name === "pkg-a"),
      cardByName["pkg-a"],
    );
    assert.equal(
      panel.browsePackageCards.find((card) => card.pack.name === "pkg-c"),
      cardByName["pkg-c"],
    );
  });

  it("searches all hydrated records but renders at most 50 cards per page", async function (testContext) {
    panel.catalogPackages = Array.from({ length: 1000 }, (_value, index) => ({
      name: `package-${String(index).padStart(4, "0")}`,
      repository: `owner/package-${index}`,
      installSource: `owner/package-${index}`,
      engines: { lumine: "*" },
    }));
    const rendering = panel.renderBrowseList();
    assert.equal(panel.browsePackageCards.length, 50);
    await rendering;

    assert.equal(panel.browsePackageCards.length, 50);
    assert.equal(panel.refs.browseContainer.querySelectorAll(".package-card").length, 50);
    assert.ok(panel.refs.pageStatus.textContent.includes("1000 result(s)"));

    const scrollIntoView = testContext.mock.method(
      panel.refs.browseContainer,
      "scrollIntoView",
      () => {},
    );
    await panel.nextPage();
    assert.equal(panel.page, 2);
    assert.equal(panel.browsePackageCards.length, 50);
    assert.ok(
      ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
        scrollIntoView.mock.calls,
        [{ block: "start" }],
      ),
    );

    scrollIntoView.mock.resetCalls();
    await panel.previousPage();
    assert.equal(panel.page, 1);
    assert.ok(
      ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
        scrollIntoView.mock.calls,
        [{ block: "start" }],
      ),
    );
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

    assert.deepEqual(
      panel.searchPackages.map(({ name }) => name),
      ["sample-package"],
    );
    assert.equal(panel.refs.resultsContainer.querySelectorAll(".package-card").length, 1);
    assert.ok(panel.refs.searchMessage.textContent.includes("incomplete"));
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
      assert.deepEqual(
        results.map(({ name }) => name),
        ["shared"],
      );
      assert.deepEqual(results[0].catalogSources, ["owner/catalog", "other/catalog"]);
      assert.equal(panel.refs.resultsContainer.querySelectorAll(".package-card").length, 1);
    });
  });

  describe("searching packages", () =>
    it("does not query the package registry", async () => {
      await panel.search("first");
      assert.ok(panel.refs.searchMessage.textContent.includes("owner/repo"));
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
    assert.equal(results.length, 1);
    assert.equal(results[0].installSource, "owner/sample-package@2.1.0");
    assert.equal(panel.refs.resultsContainer.querySelectorAll(".package-card").length, 1);
  });

  it("renders every search result card together", async () => {
    panel.catalogPackages = Array.from({ length: 6 }, (_value, index) => ({
      name: `sample-package-${index}`,
      repository: `owner/sample-package-${index}`,
      installSource: `owner/sample-package-${index}`,
    }));
    panel.catalogPromise = Promise.resolve({ schemaVersion: 1, packages: panel.catalogPackages });

    const results = await panel.search("sample");

    assert.equal(results.length, 6);
    assert.equal(panel.refs.resultsContainer.querySelectorAll(".package-card").length, 6);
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
    assert.deepEqual(
      results.map(({ name }) => name),
      ["seti-ui"],
    );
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
    assert.deepEqual(
      results.map(({ name }) => name),
      ["sample-theme"],
    );

    panel.filterType = "packages";
    results = await panel.search("sample");
    assert.deepEqual(
      results.map(({ name }) => name),
      ["sample-package"],
    );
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
    assert.equal(panel.browsePackageCards.length, 2);

    panel.setFilterType("themes");
    assert.ok(panel.refs.filterThemesButton.classList.contains("selected"));
    assert.ok(!panel.refs.filterAllButton.classList.contains("selected"));
    assert.equal(panel.browsePackageCards.length, 1);
    assert.equal(panel.browsePackageCards[0].pack.name, "browse-theme");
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
    assert.deepEqual(
      panel.browsePackageCards.map(({ pack }) => pack.name),
      ["bravo", "zulu"],
    );

    await panel.nextPage();
    assert.deepEqual(
      panel.browsePackageCards.map(({ pack }) => pack.name),
      ["alpha"],
    );

    panel.catalogPackages[0].keywords = ["match"];
    panel.catalogPackages[1].keywords = ["match"];
    assert.deepEqual(
      panel.scoreCatalog("match").map(({ name }) => name),
      ["alpha", "zulu"],
    );
  });

  it("hides the browse area while a search query is active", function () {
    panel.catalogPromise = Promise.resolve({ schemaVersion: 1, packages: [] });
    panel.refs.searchEditor.setText("sample");
    panel.performSearch();
    assert.equal(panel.refs.browseArea.style.display, "none");

    panel.refs.searchEditor.setText("");
    panel.performSearch();
    assert.equal(panel.refs.browseArea.style.display, "");
  });

  describe("searching git packages", function () {
    beforeEach((testContext) => {
      return testContext.mock.method(panel, "showGitInstallPackageCard");
    });

    it("shows a git installation card with git specific info for ssh URLs", function () {
      const query = "git@github.com:user/repo.git";
      panel.performSearchForQuery(query);
      const args = panel.showGitInstallPackageCard.mock.calls[0].arguments[0];
      assert.deepEqual(args.name, query);
      assert.ok(args.gitUrlInfo);
    });

    it("shows a git installation card with git specific info for https URLs", function () {
      const query = "https://github.com/user/repo.git";
      panel.performSearchForQuery(query);
      const args = panel.showGitInstallPackageCard.mock.calls[0].arguments[0];
      assert.deepEqual(args.name, query);
      assert.ok(args.gitUrlInfo);
    });

    it("shows a git installation card with git specific info for shortcut URLs", function () {
      const query = "user/repo";
      panel.performSearchForQuery(query);
      const args = panel.showGitInstallPackageCard.mock.calls[0].arguments[0];
      assert.deepEqual(args.name, query);
      assert.ok(args.gitUrlInfo);
    });

    it("keeps a version selector in the install source, not just the repository", function () {
      const query = "asiloisad/community-invert-colors@0.4.0";
      panel.performSearchForQuery(query);
      const args = panel.showGitInstallPackageCard.mock.calls[0].arguments[0];
      assert.deepEqual(args.name, query);
      assert.deepEqual(args.installSource, query);
      assert.deepEqual(args.repository, "asiloisad/community-invert-colors");
    });

    it("doesn't show a git installation card for normal packages", async () => {
      const query = "this-package-is-so-normal";
      await panel.performSearchForQuery(query);
      assert.equal(panel.showGitInstallPackageCard.mock.callCount(), 0);
      assert.ok(panel.refs.searchMessage.textContent.includes("owner/repo"));
    });

    describe("when a package with the same gitUrlInfo property is installed", function () {
      beforeEach(function (testContext) {
        gitUrlInfo = testContext.mock.fn();
        return panel.showGitInstallPackageCard({ gitUrlInfo: gitUrlInfo });
      });

      it("replaces the package card with the newly installed pack object", function (testContext) {
        const newPack = { gitUrlInfo: gitUrlInfo };
        testContext.mock.method(panel, "updateGitPackageCard", () => {});
        packageManager.emitter.emit("package-installed", { pack: newPack });
        assert.ok(
          panel.updateGitPackageCard.mock.calls.some((call) =>
            isDeepStrictEqual(call.arguments, [newPack]),
          ),
        );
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

  beforeEach(function (testContext) {
    manager = new PackageManager();
    const getAvatarCacheResult2 = { avatar() {} };
    testContext.mock.method(manager, "getAvatarCache", () => getAvatarCacheResult2);
    testContext.mock.method(manager, "runCatalogGit", () => {
      throw new Error("Unexpected catalogue Git command");
    });
    testContext.mock.method(manager, "mergeCatalogUpdates");
    client = manager.getCatalogClient();
    let cache = null;
    client.storage = {
      getItem: () => cache,
      setItem: (_key, value) => (cache = value),
    };
    views = [];
    requests = [];
    client.fetchImpl = (url, { signal }) => {
      assert.ok([firstSource, secondSource].includes(url));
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
    assert.equal(manager.runCatalogGit.mock.callCount(), 0);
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
    assert.equal(oldRequest.url, firstSource);
    const oldRefresh = installPanel.catalogPromise;

    installPanel.refs.searchEditor.setText("sample");
    lumine.commands.dispatch(installPanel.refs.searchEditor.element, "core:confirm");
    assert.ok(installPanel.refs.searchMessage.textContent.includes("incomplete"));

    lumine.config.set("settings-view.packageCatalogs", [secondSource]);
    await installPanel.catalogPromise;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(oldRequest.signal.aborted, true);
    assert.equal(installPanel.catalogIndexing, false);
    assert.ok(!installPanel.refs.fetchButton.classList.contains("is-checking"));
    assert.equal(installPanel.refs.cancelFetchButton.style.display, "none");
    assert.deepEqual(
      installPanel.searchPackages.map(({ name }) => name),
      ["sample-current"],
    );
    assert.ok(installPanel.refs.resultsContainer.textContent.includes("sample-current"));

    // Let a transport that ignores abort finish after the source change.
    oldRequest.reply("sample-obsolete");
    await oldRefresh;
    assert.deepEqual(client.readCache().catalogSources, [secondSource]);
    assert.deepEqual(
      Object.values(client.readCache().packages).map(({ name }) => name),
      ["sample-current"],
    );
    assert.deepEqual(
      installPanel.searchPackages.map(({ name }) => name),
      ["sample-current"],
    );
    assert.equal(manager.mergeCatalogUpdates.mock.callCount(), 0);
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
    assert.deepEqual(installPanel.catalogPackages, []);
    assert.ok(!installPanel.refs.browseContainer.textContent.includes("sample-obsolete"));
    assert.equal(installPanel.refs.catalogProgress.textContent, "");
    assert.deepEqual(client.readCache().catalogSources, [firstSource]);
    assert.equal(requests.length, 1);
  });

  it("does not start a refresh from a first-show cache read superseded by a source change", async (testContext) => {
    lumine.config.set("settings-view.packageCatalogs", [firstSource]);
    let releaseRead;
    const pendingRead = new Promise((resolve) => (releaseRead = resolve));
    const loadAll = client.loadAll.bind(client);
    testContext.mock.method(client, "loadAll", async (sources, options) => {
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

    assert.deepEqual(
      client.loadAll.mock.calls.map((call) => call.arguments).map(([sources]) => sources),
      [[firstSource], [secondSource]],
    );
    assert.ok(requests.length === 0);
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
    assert.equal(request.signal.aborted, true);
    request.reply("sample-abandoned");
    await refresh;

    assert.deepEqual(
      Object.values(client.readCache().packages).map(({ name }) => name),
      ["sample-cached"],
    );
    assert.equal(manager.mergeCatalogUpdates.mock.callCount(), 0);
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
    assert.equal(request.signal.aborted, true);
    request.reply("sample-too-late");
    await refresh;

    assert.ok(installPanel.refs.catalogProgress.textContent.includes("cancelled"));
    assert.equal(installPanel.refs.cancelFetchButton.style.display, "none");
    assert.deepEqual(
      installPanel.catalogPackages.map(({ name }) => name),
      ["sample-cached"],
    );
    assert.equal(client.readCache().cancelled, true);
    assert.equal(manager.mergeCatalogUpdates.mock.callCount(), 0);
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

    assert.equal(firstRequest.signal.aborted, false);
    await firstView.destroy();
    assert.equal(firstRequest.signal.aborted, true);
    assert.equal(secondRequest.signal.aborted, false);
    secondRequest.reply("sample-current");
    await secondRefresh;
    firstRequest.reply("sample-obsolete");
    await firstRefresh;

    assert.deepEqual(
      Object.values(client.readCache().packages).map(({ name }) => name),
      ["sample-current"],
    );
    assert.deepEqual(
      secondPanel.catalogPackages.map(({ name }) => name),
      ["sample-current"],
    );
    assert.equal(manager.mergeCatalogUpdates.mock.callCount(), 1);
  });
});
