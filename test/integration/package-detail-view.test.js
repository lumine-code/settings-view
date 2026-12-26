const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PackageDetailView = require("../../lib/package-detail-view");
const PackageManager = require("../../lib/package-manager");
const SettingsView = require("../../lib/settings-view");
const SnippetsProvider = {
  getSnippets() {
    return {};
  },
};

describe("PackageDetailView", function () {
  let packageManager = null;
  let view = null;

  const createClientSpy = (testContext) => ({
    package: testContext.mock.fn(),
    avatar: testContext.mock.fn(),
  });

  beforeEach(function () {
    packageManager = new PackageManager();
    view = null;
  });

  const loadPackageFromRemote = function (testContext, packageName, opts) {
    if (opts == null) {
      opts = {};
    }
    packageManager.client = createClientSpy(testContext);
    const packageData = require(
      path.join(__dirname, "../../spec/fixtures", packageName, "package.json"),
    );
    packageData.readme = fs.readFileSync(
      path.join(__dirname, "../../spec/fixtures", packageName, "README.md"),
      "utf8",
    );
    view = new PackageDetailView(
      { ...packageData, name: packageName, metadata: packageData },
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );
    return view.beforeShow(opts);
  };

  const loadCustomPackageFromRemote = function (testContext, packageName, opts) {
    if (opts == null) {
      opts = {};
    }
    packageManager.client = createClientSpy(testContext);
    const packageData = require(
      path.join(__dirname, "../../spec/fixtures", packageName, "package.json"),
    );
    view = new PackageDetailView(
      { ...packageData, name: packageName, metadata: packageData },
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );
    return view.beforeShow(opts);
  };

  it("renders a package when provided in `initialize`", function () {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const pack = lumine.packages.getLoadedPackage("package-with-config");
    view = new PackageDetailView(pack, new SettingsView(), packageManager, SnippetsProvider);

    // Perhaps there are more things to assert here.
    assert.equal(view.refs.title.textContent, "Package With Config");
  });

  it("renders the initial README once", (testContext) => {
    const renderReadme = testContext.mock.method(PackageDetailView.prototype, "renderReadme");
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const pack = lumine.packages.getLoadedPackage("package-with-config");

    view = new PackageDetailView(pack, new SettingsView(), packageManager, SnippetsProvider);

    assert.equal(renderReadme.mock.callCount(), 1);
  });

  it("always routes Markdown files through the deferred preview opener", (testContext) => {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const pack = lumine.packages.getLoadedPackage("package-with-config");
    view = new PackageDetailView(pack, new SettingsView(), packageManager, SnippetsProvider);
    const openResult = Promise.resolve();
    testContext.mock.method(lumine.workspace, "open", () => openResult);

    view.openMarkdownFile("/tmp/read me.md");

    assert.ok(
      lumine.workspace.open.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["markdown-preview:///tmp/read%20me.md"]),
      ),
    );
  });

  it("shows every section at once and lists them in the table of contents", (testContext) => {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const pack = lumine.packages.getLoadedPackage("package-with-config");
    const settingsView = new SettingsView();
    const showToc = testContext.mock.method(settingsView, "showTableOfContents");
    view = new PackageDetailView(pack, settingsView, packageManager, SnippetsProvider);

    // Sections stack in one long scrolling list, so nothing is hidden…
    const settingsSection = view.refs.sections.querySelector('[data-section="settings"]');
    const readmeSection = view.refs.sections.querySelector('[data-section="readme"]');
    assert.equal(settingsSection.style.display, "");
    assert.equal(readmeSection.style.display, "");

    // …except a section with nothing in it: this package registers no keybindings.
    assert.equal(view.refs.sections.querySelector('[data-section="keymap"]').style.display, "none");

    // The sidebar table of contents is the navigation: one entry per section, in
    // list order, and clicking it scrolls there.
    const sections = showToc.mock.calls.at(-1).arguments[0].filter((entry) => entry.level === 1);
    assert.deepEqual(
      sections.map((entry) => entry.label),
      ["Settings", "README"],
    );
    const scrollIntoView = testContext.mock.method(settingsSection, "scrollIntoView", () => {});
    sections[0].onClick();
    assert.ok(scrollIntoView.mock.callCount() > 0);
  });

  it("shows a grammar in the detail sections and table of contents", (testContext) => {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const pack = lumine.packages.getLoadedPackage("package-with-config");
    const grammar = {
      name: "Tree-sitter Test",
      scopeName: "source.tree-sitter-test",
      type: "tree-sitter",
      packageName: pack.name,
      grammarFilePath: path.join(pack.path, "grammars", "tree-sitter-test.json"),
      fileTypes: ["tst"],
    };
    const getGrammarsResult = [lumine.grammars.nullGrammar, grammar];
    testContext.mock.method(lumine.grammars, "getGrammars", () => getGrammarsResult);
    const settingsView = new SettingsView();
    const showToc = testContext.mock.method(settingsView, "showTableOfContents");

    view = new PackageDetailView(pack, settingsView, packageManager, SnippetsProvider);

    const grammarSection = view.refs.sections.querySelector('[data-section="grammars"]');
    const grammarPanels = grammarSection.querySelectorAll(".settings-panel");
    assert.equal(grammarPanels.length, 1);
    assert.equal(
      grammarPanels[0].querySelector(".grammar-scope").textContent,
      "Scope: source.tree-sitter-test",
    );
    assert.equal(
      grammarPanels[0].querySelector(".grammar-filetypes").textContent,
      "File Types: tst",
    );
    assert.equal(grammarSection.style.display, "");
    const labels = showToc.mock.calls
      .at(-1)
      .arguments[0].filter((entry) => entry.level === 1)
      .map((entry) => entry.label);
    assert.ok(labels.includes("Grammars"));
  });

  it("keeps every section listed when the sections refresh", (testContext) => {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const pack = lumine.packages.getLoadedPackage("package-with-config");
    const settingsView = new SettingsView();
    const showToc = testContext.mock.method(settingsView, "showTableOfContents");
    view = new PackageDetailView(pack, settingsView, packageManager, SnippetsProvider);

    view.updateInstalledState();

    const settingsSection = view.refs.sections.querySelector('[data-section="settings"]');
    assert.equal(settingsSection.style.display, "");
    const labels = showToc.mock.calls.at(-1).arguments[0].map((entry) => entry.label);
    assert.ok(labels.includes("Settings"));
    assert.ok(labels.includes("README"));
  });

  it("drops and restores the sections as the package is disabled and enabled", (testContext) => {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const pack = lumine.packages.getLoadedPackage("package-with-config");
    const settingsView = new SettingsView();
    const showToc = testContext.mock.method(settingsView, "showTableOfContents");
    view = new PackageDetailView(pack, settingsView, packageManager, SnippetsProvider);

    const sectionKeys = () =>
      Array.from(view.refs.sections.children).map((element) => element.dataset.section);
    const listedSections = () =>
      showToc.mock.calls
        .at(-1)
        .arguments[0].filter((entry) => entry.level === 1)
        .map((e) => e.label);
    assert.ok(sectionKeys().includes("settings"));

    // Disabling the package takes effect in the panel that is open: a disabled
    // package contributes no settings, keybindings, grammars, or snippets, so
    // those sections go — no need to leave the panel and come back. Docs stay:
    // they are files on disk, and this package ships none, so the section is
    // present but empty and therefore hidden.
    lumine.config.pushAtKeyPath("core.disabledPackages", "package-with-config");
    assert.deepEqual(sectionKeys(), ["readme", "docs"]);
    assert.deepEqual(listedSections(), ["README"]);
    assert.equal(view.refs.startupTime.style.display, "none");

    // Enabling it again brings them back, ahead of the README.
    lumine.config.removeAtKeyPath("core.disabledPackages", "package-with-config");
    assert.deepEqual(sectionKeys(), [
      "settings",
      "keymap",
      "grammars",
      "snippets",
      "readme",
      "docs",
    ]);
    assert.deepEqual(listedSections(), ["Settings", "README"]);
    assert.equal(view.refs.startupTime.style.display, "");
  });

  it("shows a shadowed copy like a package that is not installed", () => {
    // The loaded package of this name lives somewhere else, so this directory
    // contributes nothing to the install: no settings, no keybindings, and not
    // even the documents it ships, since none of it is running.
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const loadedPackage = lumine.packages.getLoadedPackage("package-with-config");
    const shadowedCopy = {
      ...loadedPackage.metadata,
      name: loadedPackage.name,
      path: path.join(path.dirname(loadedPackage.path), "zz-another-copy"),
      directoryName: "zz-another-copy",
      isShadowed: true,
      shadowedBy: {
        name: loadedPackage.name,
        dirname: path.basename(loadedPackage.path),
        path: loadedPackage.path,
        tier: "installed",
      },
      metadata: loadedPackage.metadata,
    };

    view = new PackageDetailView(
      shadowedCopy,
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );

    const sectionKeys = Array.from(view.refs.sections.children).map(
      (element) => element.dataset.section,
    );
    assert.deepEqual(sectionKeys, ["readme"]);
    assert.equal(view.getMatchingLoadedPackage(), null);
    assert.equal(view.packageIsEnabled(), false);
  });

  describe("the documents a package ships in docs/", () => {
    const openDetailView = (fixture, settingsView = new SettingsView()) => {
      lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", fixture));
      const pack = lumine.packages.getLoadedPackage(fixture);
      view = new PackageDetailView(pack, settingsView, packageManager, SnippetsProvider);
      return view;
    };
    const docsSection = () => view.refs.sections.querySelector('[data-section="docs"]');

    it("renders one block per document, in order", () => {
      openDetailView("package-with-docs");

      const docs = Array.from(docsSection().querySelectorAll(".package-doc"));
      assert.deepEqual(
        docs.map((element) => element.dataset.docFile),
        ["a.provider.md", "b.provider.md"],
      );
      assert.equal(docsSection().style.display, "");

      // The markdown is rendered, not shown as source.
      assert.equal(docs[0].querySelector("h1").textContent, "a.provider");
    });

    it("hides the section for a package that ships no documents", () => {
      openDetailView("package-with-config");

      assert.equal(docsSection().querySelector(".package-doc"), null);
      assert.equal(docsSection().style.display, "none");
    });

    it("nests the document headers under its entry in the table of contents", (testContext) => {
      const settingsView = new SettingsView();
      const showToc = testContext.mock.method(settingsView, "showTableOfContents");
      openDetailView("package-with-docs", settingsView);

      const entries = showToc.mock.calls.at(-1).arguments[0];

      // One entry for the section, last of the list.
      assert.deepEqual(
        entries.filter((entry) => entry.level === 1).map((entry) => entry.label),
        ["Settings", "README", "Documentation"],
      );

      // The documents' own headers follow it, nested just as the README's are.
      const header = (label) => entries.filter((entry) => entry.label === label);
      assert.equal(header("a.provider")[0].level, 2);
      assert.equal(header("b.provider")[0].level, 2);
      assert.equal(header("Contract").length, 2);
      assert.equal(header("Contract")[0].level, 3);
      assert.equal(header("Contract")[0].icon, "icon-chevron-right");

      // Clicking a header scrolls to it in the list.
      const heading = docsSection().querySelector("h1");
      const scrollIntoView = testContext.mock.method(heading, "scrollIntoView", () => {});
      header("a.provider")[0].onClick();
      assert.ok(scrollIntoView.mock.callCount() > 0);
    });

    it("keeps the section while the package is disabled", () => {
      openDetailView("package-with-docs");
      assert.equal(docsSection().querySelectorAll(".package-doc").length, 2);

      // The documents are files on disk, so unlike the sections describing what
      // the package contributes while running, they read the same either way.
      lumine.config.pushAtKeyPath("core.disabledPackages", "package-with-docs");
      assert.equal(docsSection().querySelectorAll(".package-doc").length, 2);
      assert.equal(docsSection().style.display, "");

      lumine.config.removeAtKeyPath("core.disabledPackages", "package-with-docs");
      assert.equal(docsSection().querySelectorAll(".package-doc").length, 2);
    });

    it("resolves a fragment link within the document that was clicked", (testContext) => {
      openDetailView("package-with-docs");

      // Every contract document uses the same headings, so `#contract` exists
      // once per file and the ids collide across them.
      const [first, second] = docsSection().querySelectorAll(".package-doc");
      const link = first.querySelector('a[href="#contract"]');
      const target = first.querySelector("#user-content-contract");
      const sibling = second.querySelector("#user-content-contract");
      testContext.mock.method(target, "scrollIntoView", () => {});
      testContext.mock.method(sibling, "scrollIntoView", () => {});

      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

      assert.ok(target.scrollIntoView.mock.callCount() > 0);
      assert.equal(sibling.scrollIntoView.mock.callCount(), 0);
    });
  });

  it("adds the sections when a package that started disabled is enabled", async () => {
    const packagePath = path.join(__dirname, "../../spec/fixtures", "package-with-config");
    lumine.packages.packageDirPaths.push(path.join(__dirname, "../../spec/fixtures"));
    lumine.config.pushAtKeyPath("core.disabledPackages", "package-with-config");
    const metadata = { ...require(path.join(packagePath, "package.json")) };

    // A disabled package is never loaded, so the Packages list hands the detail
    // view what it read off disk rather than a loaded package.
    view = new PackageDetailView(
      { ...metadata, path: packagePath, metadata },
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );
    const settingsSection = () => view.refs.sections.querySelector('[data-section="settings"]');
    assert.equal(settingsSection(), null);

    // Enabling it loads the package, so its settings appear in the panel that is
    // already open, built from the package that was just loaded.
    await lumine.packages.enablePackage("package-with-config");
    assert.equal(view.pack, lumine.packages.getLoadedPackage("package-with-config"));
    assert.notEqual(settingsSection(), null);
    assert.notEqual(settingsSection().querySelector(".control-group"), null);
  });

  it("renders an installed package README with its file path", function (testContext) {
    const packagePath = path.join(__dirname, "../../spec/fixtures", "package-with-readme");
    lumine.packages.loadPackage(packagePath);
    const pack = lumine.packages.getLoadedPackage("package-with-readme");
    const render = testContext.mock.method(lumine.tools.markdown, "render");

    view = new PackageDetailView(pack, new SettingsView(), packageManager, SnippetsProvider);

    assert.ok(render.mock.callCount() > 0);
    assert.equal(
      render.mock.calls.at(-1).arguments[1].filePath,
      path.join(packagePath, "README.md"),
    );
  });

  it("shows only the README while a version other than the installed one is selected", function () {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const pack = lumine.packages.getLoadedPackage("package-with-config");
    view = new PackageDetailView(pack, new SettingsView(), packageManager, SnippetsProvider);

    const readmeSection = view.refs.sections.querySelector('[data-section="readme"]');
    const settingsSection = view.refs.sections.querySelector('[data-section="settings"]');
    // The settings belong to the installed version, so they are listed for it.
    assert.equal(settingsSection.style.display, "");

    // Previewing a different version restricts the list to just the README: the
    // config sections describe the installed copy, so they are hidden.
    view.applySelectedRef({ previewVersion: true });
    assert.notEqual(readmeSection.style.display, "none");
    assert.equal(settingsSection.style.display, "none");

    // Returning to the installed version brings the config sections back.
    view.applySelectedRef({ previewVersion: false });
    assert.equal(settingsSection.style.display, "");
  });

  it("names the license on the card and links the LICENSE button to GitHub", function (testContext) {
    const sha = "a".repeat(40);
    const metadata = {
      name: "pkg-with-license",
      version: "1.0.0",
      repository: "owner/pkg-with-license",
      owner: "owner",
      engines: { lumine: "*" },
      originKey: `github.com/owner/pkg-with-license`,
      resolvedSha: sha,
      readme: "# pkg-with-license",
      // The SPDX id is all the card shows; the text itself stays on GitHub.
      license: "MIT",
      licenseSource: `https://github.com/owner/pkg-with-license/blob/${sha}/LICENSE`,
    };
    view = new PackageDetailView(
      { ...metadata, metadata },
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );

    assert.equal(view.packageCard.element.querySelector(".package-license").textContent, "MIT");
    // The license is no longer a section of its own in the list.
    assert.equal(view.refs.sections.querySelector('[data-section="license"]'), null);

    assert.notEqual(view.refs.licenseButton.style.display, "none");
    testContext.mock.method(lumine.shell, "openExternal", () => {});
    view.refs.licenseButton.click();
    assert.ok(
      ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
        lumine.shell.openExternal.mock.calls,
        [metadata.licenseSource],
      ),
    );
  });

  it("asks the catalog where the LICENSE is only once the button is clicked", async (testContext) => {
    const client = packageManager.getCatalogClient();
    const source = `https://github.com/owner/pkg-lazy-license/blob/${"b".repeat(40)}/LICENSE.md`;
    const loadLicenseResult = Promise.resolve({ body: "MIT License…", source });
    const loadLicense = testContext.mock.method(client, "loadLicense", () => loadLicenseResult);
    const loadReadmeResult = Promise.resolve(null);
    testContext.mock.method(client, "loadReadme", () => loadReadmeResult);
    testContext.mock.method(lumine.shell, "openExternal", () => {});

    const metadata = {
      name: "pkg-lazy-license",
      version: "1.0.0",
      repository: "owner/pkg-lazy-license",
      owner: "owner",
      engines: { lumine: "*" },
      originKey: "github.com/owner/pkg-lazy-license",
      resolvedSha: "b".repeat(40),
      readme: "# pkg-lazy-license",
      license: "MIT",
    };
    view = new PackageDetailView(
      { ...metadata, metadata },
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );

    // Merely opening the package fetches nothing: the SPDX id is on the card and
    // the file name is only needed when the button is used.
    assert.equal(loadLicense.mock.callCount(), 0);
    assert.notEqual(view.refs.licenseButton.style.display, "none");

    await view.openLicense();
    assert.ok(loadLicense.mock.callCount() > 0);
    assert.ok(
      lumine.shell.openExternal.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, [source]),
      ),
    );
  });

  it("opens third-party notices lazily and forgets their URL when the selected ref changes", async (testContext) => {
    const client = packageManager.getCatalogClient();
    const source = `https://github.com/owner/pkg-notices/blob/${"b".repeat(40)}/THIRD_PARTY_NOTICES`;
    const loadThirdPartyNoticesResult = Promise.resolve({ body: "Inherited terms", source });
    const loadNotices = testContext.mock.method(
      client,
      "loadThirdPartyNotices",
      () => loadThirdPartyNoticesResult,
    );
    const loadReadmeResult2 = Promise.resolve(null);
    testContext.mock.method(client, "loadReadme", () => loadReadmeResult2);
    testContext.mock.method(lumine.shell, "openExternal", () => {});
    const metadata = {
      name: "pkg-notices",
      version: "1.0.0",
      repository: "owner/pkg-notices",
      owner: "owner",
      engines: { lumine: "*" },
      originKey: "github.com/owner/pkg-notices",
      resolvedSha: "b".repeat(40),
      readme: "# pkg-notices",
      license: "MIT",
    };
    view = new PackageDetailView(
      { ...metadata, metadata },
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );
    assert.equal(loadNotices.mock.callCount(), 0);
    assert.notEqual(view.refs.noticesButton.style.display, "none");
    await view.openThirdPartyNotices();
    assert.ok(loadNotices.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [metadata])));
    assert.ok(
      lumine.shell.openExternal.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, [source]),
      ),
    );
    assert.equal(metadata.noticesSource, source);
    view.applySelectedRef({ resolvedSha: "c".repeat(40), previewVersion: true });
    assert.equal(metadata.noticesSource, undefined);
  });

  it("makes both local legal files accessible for packages without a remote origin", async (testContext) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lumine-local-notices-"));
    try {
      fs.writeFileSync(path.join(directory, "LICENSE"), "Own license");
      fs.writeFileSync(path.join(directory, "THIRD_PARTY_NOTICES"), "Inherited terms");
      lumine.packages.loadPackage(
        path.join(__dirname, "../../spec/fixtures", "package-with-config"),
      );
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      view = new PackageDetailView(pack, new SettingsView(), packageManager, SnippetsProvider);
      view.pack = { ...pack, path: directory, metadata: { name: pack.name, license: "MIT" } };
      view.updateFileButtons();
      testContext.mock.method(view, "openMarkdownFile", () => {});
      await view.openLicense();
      await view.openThirdPartyNotices();
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          view.openMarkdownFile.mock.calls,
          [path.join(directory, "LICENSE")],
        ),
      );
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          view.openMarkdownFile.mock.calls,
          [path.join(directory, "THIRD_PARTY_NOTICES")],
        ),
      );
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("hides the LICENSE button for a package with no license at all", function () {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const pack = lumine.packages.getLoadedPackage("package-with-config");
    view = new PackageDetailView(pack, new SettingsView(), packageManager, SnippetsProvider);

    assert.equal(view.licensePath, null);
    assert.equal(view.refs.licenseButton.style.display, "none");
  });

  it("scrolls to the Settings section when the Settings button opens it", (testContext) => {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    const pack = lumine.packages.getLoadedPackage("package-with-config");
    view = new PackageDetailView(pack, new SettingsView(), packageManager, SnippetsProvider);

    // Opening via the card's Settings button scrolls straight to that section,
    // beating the scroll position the panel was last left at.
    const settingsSection = view.refs.sections.querySelector('[data-section="settings"]');
    const scrollIntoView = testContext.mock.method(settingsSection, "scrollIntoView", () => {});
    view.scrollPosition = 120;
    view.beforeShow({ initialSection: "settings" });
    view.show();
    assert.equal(scrollIntoView.mock.callCount(), 1);
    assert.equal(view.scrollPosition, undefined);

    // Any other open leaves the list where the reader left it.
    view.scrollPosition = 120;
    view.beforeShow({});
    view.show();
    assert.equal(scrollIntoView.mock.callCount(), 1);
    assert.equal(view.scrollPosition, 120);
  });

  it("keeps the overridden bundled card shadowed in its detail view", function () {
    const metadata = {
      name: "shadowed-pkg",
      version: "1.0.0",
      description: "A bundled package overridden by an installed copy.",
      repository: "https://github.com/lumine-code/lumine",
    };
    view = new PackageDetailView(
      { ...metadata, name: "shadowed-pkg", metadata, isShadowed: true, packageKind: "builtin" },
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );

    // The embedded card must reflect the shadow state even though its metadata
    // (the shared bundled object) doesn't carry the flag — it comes via options.
    assert.equal(view.packageCard.isShadowed, true);
    assert.ok(view.packageCard.element.classList.contains("is-shadowed"));
    // No Override/Replace action on a shadowed card.
    assert.equal(view.packageCard.element.querySelector(".replace-button"), null);
  });

  it("nests the README headers under its entry in the table of contents", function (testContext) {
    const settingsView = new SettingsView();
    const showToc = testContext.mock.method(settingsView, "showTableOfContents");
    const metadata = {
      name: "toc-pkg",
      version: "1.0.0",
      repository: "owner/toc-pkg",
      owner: "owner",
      engines: { lumine: "*" },
      readme: "# Title\n\nintro\n\n## Features\n\n- a\n\n## Usage\n\ntext",
    };
    view = new PackageDetailView(
      { ...metadata, metadata },
      settingsView,
      packageManager,
      SnippetsProvider,
    );

    assert.ok(showToc.mock.callCount() > 0);
    const entries = showToc.mock.calls.at(-1).arguments[0];

    // This package is not installed, so the README is the only section there is
    // to list, and its own headers follow it indented one level below.
    assert.equal(entries[0].label, "README");
    assert.equal(entries[0].level, 1);
    const header = (label) => entries.find((entry) => entry.label.includes(label));
    assert.equal(header("Title").level, 2);
    assert.equal(header("Features").level, 3);
    assert.equal(header("Usage").level, 3);

    // Every entry carries an icon: the sections their own, the headers a
    // uniform marker.
    assert.equal(
      entries.every((entry) => entry.icon),
      true,
    );
    assert.equal(header("Features").icon, "icon-chevron-right");

    // Clicking a header scrolls to it in the list.
    const heading = view.readmeView.packageReadme.querySelector("h2");
    const scrollIntoView = testContext.mock.method(heading, "scrollIntoView", () => {});
    header("Features").onClick();
    assert.ok(scrollIntoView.mock.callCount() > 0);
  });

  it("does not call the lumine.io api for package metadata when present", function (testContext) {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-config"));
    packageManager.client = createClientSpy(testContext);
    view = new PackageDetailView(
      { name: "package-with-config" },
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );

    // The package is already loaded locally, so no registry request is made.
    assert.ok(packageManager.client.package.mock.callCount() === 0);
  });

  it("uses hydrated metadata without calling the legacy API by name", function (testContext) {
    loadPackageFromRemote(testContext, "package-with-readme");
    assert.notEqual(view.refs.loadingMessage, null);
    assert.equal(view.refs.loadingMessage.classList.contains("hidden"), true);
    assert.equal(packageManager.client.package.mock.callCount(), 0);
  });

  it("does not expose a loaded package through a same-named card from another origin", function () {
    const packagePath = path.join(__dirname, "../../spec/fixtures", "package-with-config");
    lumine.packages.loadPackage(packagePath);
    const metadata = {
      name: "package-with-config",
      version: "1.0.0",
      repository: "https://github.com/different/package-with-config",
      originKey: "github.com/different/package-with-config",
      resolvedSha: "a".repeat(40),
      engines: { lumine: "*" },
    };

    view = new PackageDetailView(
      { ...metadata, metadata },
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );

    assert.equal(view.pack.metadata.repository, metadata.repository);
    assert.equal(view.readmePath, null);
    assert.equal(view.refs.openButton.style.display, "none");
    assert.equal(view.refs.sections.querySelector(".settings-panel"), null);
  });

  it("shows an error when an unknown package has no metadata, without querying the registry", function (testContext) {
    packageManager.client = createClientSpy(testContext);

    view = new PackageDetailView(
      { name: "nonexistent-package" },
      new SettingsView(),
      packageManager,
      SnippetsProvider,
    );

    assert.equal(packageManager.client.package.mock.callCount(), 0);
    assert.notEqual(view.refs.errorMessage.classList.contains("hidden"), true);
    assert.equal(view.refs.loadingMessage.classList.contains("hidden"), true);
    assert.ok(view.element.querySelectorAll(".package-card").length === 0);
  });

  it("renders the README successfully after a call to the lumine.io api", function (testContext) {
    loadPackageFromRemote(testContext, "package-with-readme");
    assert.notEqual(view.packageCard, undefined);
    assert.equal(view.packageCard.refs.packageName.textContent, "package-with-readme");
    assert.equal(view.element.querySelectorAll(".package-readme").length, 1);
  });

  it("renders the README successfully with sanitized html", function (testContext) {
    loadPackageFromRemote(testContext, "package-with-readme");
    assert.ok(view.element.querySelectorAll(".package-readme script").length === 0);
    assert.ok(view.element.querySelectorAll(".package-readme iframe").length === 0);
    assert.equal(
      view.element.querySelectorAll('.package-readme input[type="checkbox"][disabled]').length,
      2,
    );
    assert.equal(
      view.element.querySelector('img[alt="AbsoluteImage"]').getAttribute("data-external-src"),
      "https://example.com/static/image.jpg",
    );
    assert.equal(view.element.querySelector('img[alt="AbsoluteImage"]').getAttribute("src"), null);
    assert.equal(
      view.element.querySelector('img[alt="RelativeImage"]').getAttribute("data-external-src"),
      "https://github.com/example/package-with-readme/raw/HEAD/static/image.jpg",
    );
    assert.equal(
      view.element.querySelector('img[alt="Base64Image"]').getAttribute("src"),
      "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==",
    );
  });

  it("renders the README when the package path is undefined", function () {
    lumine.packages.loadPackage(path.join(__dirname, "../../spec/fixtures", "package-with-readme"));
    const pack = lumine.packages.getLoadedPackage("package-with-readme");
    delete pack.path;
    view = new PackageDetailView(pack, new SettingsView(), packageManager, SnippetsProvider);

    assert.notEqual(view.packageCard, undefined);
    assert.equal(view.packageCard.refs.packageName.textContent, "package-with-readme");
    assert.equal(view.element.querySelectorAll(".package-readme").length, 1);
  });

  it("triggers a report issue button click and checks that the fallback repository issue tracker URL was opened", function (testContext) {
    loadCustomPackageFromRemote(testContext, "package-without-bugs-property");
    testContext.mock.method(lumine.shell, "openExternal", () => {});
    view.refs.issueButton.click();
    assert.ok(
      lumine.shell.openExternal.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, [
          "https://github.com/example/package-without-bugs-property/issues/new",
        ]),
      ),
    );
  });

  it("triggers a report issue button click and checks that the bugs URL string was opened", function (testContext) {
    loadCustomPackageFromRemote(testContext, "package-with-bugs-property-url-string");
    testContext.mock.method(lumine.shell, "openExternal", () => {});
    view.refs.issueButton.click();
    assert.ok(
      lumine.shell.openExternal.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["https://example.com/custom-issue-tracker/new"]),
      ),
    );
  });

  it("triggers a report issue button click and checks that the bugs URL was opened", function (testContext) {
    loadCustomPackageFromRemote(testContext, "package-with-bugs-property-url");
    testContext.mock.method(lumine.shell, "openExternal", () => {});
    view.refs.issueButton.click();
    assert.ok(
      lumine.shell.openExternal.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["https://example.com/custom-issue-tracker/new"]),
      ),
    );
  });

  it("triggers a report issue button click and checks that the bugs email link was opened", function (testContext) {
    loadCustomPackageFromRemote(testContext, "package-with-bugs-property-email");
    testContext.mock.method(lumine.shell, "openExternal", () => {});
    view.refs.issueButton.click();
    assert.ok(
      lumine.shell.openExternal.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["mailto:issues@example.com"]),
      ),
    );
  });

  it("should show 'Install' as the first breadcrumb by default", function (testContext) {
    loadPackageFromRemote(testContext, "package-with-readme");
    assert.equal(view.refs.breadcrumb.textContent, "Install");
  });
});
