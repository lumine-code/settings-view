const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("fs");
const os = require("os");
const path = require("path");
const PackageCard = require("../../lib/package-card");
const PackageManager = require("../../lib/package-manager");
const SettingsView = require("../../lib/settings-view");

describe("PackageCard", function () {
  const setPackageStatusSpies = function (testContext, opts) {
    const isInstalledResult = opts.installed;
    testContext.mock.method(PackageCard.prototype, "isInstalled", () => isInstalledResult);
    const isDisabledResult = opts.disabled;
    testContext.mock.method(PackageCard.prototype, "isDisabled", () => isDisabledResult);
    const hasSettingsResult = opts.hasSettings;
    testContext.mock.method(PackageCard.prototype, "hasSettings", () => hasSettingsResult);
  };

  let [card, packageManager] = [];

  beforeEach(function () {
    packageManager = new PackageManager();
  });

  it("doesn't show the disable control for a theme", function (testContext) {
    setPackageStatusSpies(testContext, { installed: true, disabled: false });
    card = new PackageCard(
      { theme: "syntax", name: "test-theme" },
      new SettingsView(),
      packageManager,
    );
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.enablementButton), false);
  });

  it("doesn't show the status indicator for a theme", function (testContext) {
    setPackageStatusSpies(testContext, { installed: true, disabled: false });
    card = new PackageCard(
      { theme: "syntax", name: "test-theme" },
      new SettingsView(),
      packageManager,
    );
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.statusIndicatorButton), false);
  });

  it("doesn't show the settings button for a theme", function (testContext) {
    setPackageStatusSpies(testContext, { installed: true, disabled: false });
    card = new PackageCard(
      { theme: "syntax", name: "test-theme" },
      new SettingsView(),
      packageManager,
    );
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.settingsButton), false);
  });

  it("doesn't show the settings button on the settings view", function (testContext) {
    setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: true });
    card = new PackageCard({ name: "test-package" }, new SettingsView(), packageManager, {
      onSettingsView: true,
    });
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.settingsButton), false);
  });

  it("removes the settings button if a package has no settings", function (testContext) {
    setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
    card = new PackageCard({ name: "test-package" }, new SettingsView(), packageManager);
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.settingsButton), false);
  });

  it("removes the uninstall button if a package has is a bundled package", function (testContext) {
    setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: true });
    card = new PackageCard({ name: "search-panel" }, new SettingsView(), packageManager);
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.uninstallButton), false);
  });

  describe("display name for Git packages", function () {
    const gitUrlInfo = { project: "community-invert-colors", type: "github" };

    it("labels a pre-install Git card with the repository project name", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      card = new PackageCard(
        {
          name: "asiloisad/community-invert-colors@0.4.0",
          repository: "asiloisad/community-invert-colors",
          gitUrlInfo,
        },
        new SettingsView(),
        packageManager,
      );
      assert.equal(card.refs.packageName.textContent, "community-invert-colors");
    });

    it("labels an installed package with its real package.json name", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false });
      card = new PackageCard(
        {
          name: "invert-colors",
          repository: "asiloisad/community-invert-colors",
          gitUrlInfo,
          apmInstallSource: { type: "git", source: "asiloisad/community-invert-colors" },
        },
        new SettingsView(),
        packageManager,
      );
      assert.equal(card.refs.packageName.textContent, "invert-colors");
    });
  });

  for (const closeBeforeResponse of [false, true]) {
    it(`${closeBeforeResponse ? "ignores a delayed avatar after destroying" : "loads a delayed avatar into"} its package card`, async (testContext) => {
      setPackageStatusSpies(testContext, { installed: false, disabled: false, hasSettings: false });
      let completeResponse, delivered;
      const response = new Promise((resolve) => (completeResponse = resolve));
      const avatarCache = {
        avatar: testContext.mock.fn((_owner, callback) => {
          delivered = response.then((avatarPath) => callback(null, avatarPath));
        }),
      };
      const getAvatarCacheResult = avatarCache;
      testContext.mock.method(packageManager, "getAvatarCache", () => getAvatarCacheResult);
      card = new PackageCard(
        {
          name: "sample-package",
          repository: "owner/sample-package",
          originKey: "github.com/owner/sample-package",
          status: "ready",
        },
        new SettingsView(),
        packageManager,
      );
      const avatar = card.refs.avatar;
      const initialSource = avatar.getAttribute("src");
      const avatarPath = path.join(
        lumine.application.getResourcePath(),
        "resources",
        "app-icons",
        "lumine.png",
      );
      try {
        if (closeBeforeResponse) {
          await card.destroy();
          assert.equal(card.refs.avatar, undefined);
        }
        completeResponse(avatarPath);
        await assert.doesNotReject(delivered);

        assert.equal(avatarCache.avatar.mock.calls.at(-1).arguments[0], "owner");
        assert.equal(
          avatar.getAttribute("src"),
          closeBeforeResponse ? initialSource : `file://${avatarPath}`,
        );
      } finally {
        if (!card.destroyed) await card.destroy();
        completeResponse(avatarPath);
      }
    });
  }

  it("loads the author avatar for a hydrated installed card", function (testContext) {
    setPackageStatusSpies(testContext, { installed: false, disabled: false });
    const avatarCache = { avatar: testContext.mock.fn() };
    const getAvatarCacheResult2 = avatarCache;
    testContext.mock.method(packageManager, "getAvatarCache", () => getAvatarCacheResult2);

    card = new PackageCard(
      {
        name: "sample-package",
        repository: "owner/sample-package",
        originKey: "github.com/owner/sample-package",
        status: "ready",
      },
      new SettingsView(),
      packageManager,
    );

    // The avatar comes from the author's GitHub avatar URL by owner login, not
    // the package registry, so catalog cards show it too.
    assert.ok(avatarCache.avatar.mock.callCount() > 0);
    assert.equal(avatarCache.avatar.mock.calls.at(-1).arguments[0], "owner");
  });

  describe("the directory a package lives in", function () {
    it("is named beside the repository when it is not the package's own name", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false });
      card = new PackageCard(
        { name: "invert-colors", directoryName: "community-invert-colors" },
        new SettingsView(),
        packageManager,
      );
      assert.equal(card.refs.packageDirectory.textContent, "community-invert-colors");
      assert.equal(card.refs.packageDirectory.style.display, "");
      // It says where this copy is, not where to go: the repository is the link.
      assert.equal(card.refs.packageDirectory.tagName, "SPAN");
      assert.equal(card.refs.packageMessage.textContent, "");
    });

    it("is named on a shadowed copy too", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      card = new PackageCard(
        {
          name: "invert-colors",
          directoryName: "zz-old-copy",
          isShadowed: true,
          shadowedBy: { name: "invert-colors", dirname: "invert-colors", tier: "installed" },
        },
        new SettingsView(),
        packageManager,
      );
      assert.equal(card.refs.packageDirectory.textContent, "zz-old-copy");
      // Which copy loads is the dot's to say, and it says it once.
      assert.equal(card.refs.packageMessage.textContent, "");
      const badge = card.badgeViews.find((view) => view.badge.title === "Shadowed");
      assert.ok(badge.badge.text.includes("invert-colors"));
    });

    it("says nothing when the directory matches the package name", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false });
      card = new PackageCard(
        { name: "invert-colors", directoryName: "invert-colors" },
        new SettingsView(),
        packageManager,
      );
      assert.equal(card.refs.packageDirectory.textContent, "");
      assert.equal(card.refs.packageDirectory.style.display, "none");
    });

    it("says nothing for a card without directory information", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      card = new PackageCard(
        { name: "some-package", repository: "owner/some-package" },
        new SettingsView(),
        packageManager,
      );
      assert.equal(card.refs.packageDirectory.textContent, "");
    });
  });

  describe("replacing a conflicting package", function () {
    it("offers Replace when a different package holds the name, and swaps on click", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false });
      const getInstalledMetadataResult = {
        name: "linter",
        version: "1.0.0",
        apmInstallSource: { type: "git", origin: "author-a/linter" },
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult,
      );
      const replaceSpy = testContext.mock.method(packageManager, "replace", () => {});

      card = new PackageCard(
        { name: "linter", repository: "author-b/linter", installSource: "author-b/linter" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.replaceButton), true);
      assert.equal(isDisplayed(card.refs.installButton), false);

      card.refs.replaceButton.click();

      assert.ok(replaceSpy.mock.callCount() > 0);
      assert.equal(replaceSpy.mock.calls.at(-1).arguments[0].name, "linter");
    });

    it("hides Replace for a normal installable package", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      card = new PackageCard(
        { name: "solo", repository: "owner/solo", installSource: "owner/solo" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.replaceButton), false);
    });

    it("never conflicts with itself when the card is built from the installed package", function (testContext) {
      // A hand-linked checkout can report identities that disagree between
      // sources (e.g. a stale Git remote vs an updated package.json), but a
      // card carrying the install path IS the installed package.
      setPackageStatusSpies(testContext, { installed: true, disabled: false });
      const getInstalledMetadataResult2 = {
        name: "linter",
        version: "1.0.0",
        repository: "https://github.com/new-owner/linter",
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult2,
      );
      card = new PackageCard(
        {
          name: "linter",
          version: "1.0.0",
          path: "/home/user/.editor/packages/linter",
          repository: "old-owner/linter",
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.replaceButton), false);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
    });
  });

  describe("Git ref selection", function () {
    it("lists every cached tag and the default branch as version choices", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      card = new PackageCard(
        {
          name: "ref-package",
          repository: "owner/ref-package",
          installSource: "owner/ref-package",
          originKey: "github.com/owner/ref-package",
          status: "ready",
          engines: { lumine: "*" },
          selectedRef: { type: "latest", value: "v2.0.0" },
          resolvedSha: "a".repeat(40),
          refs: {
            latestStable: { name: "v2.0.0", sha: "a".repeat(40) },
            defaultBranch: "main",
            tags: [
              { name: "v2.0.0", sha: "a".repeat(40) },
              { name: "nightly", sha: "b".repeat(40) },
            ],
          },
        },
        new SettingsView(),
        packageManager,
      );
      const labels = card.refs.versionValue.items.map(({ label }) => label);
      assert.deepEqual(labels, ["@v2.0.0", "@nightly", "~main"]);
      assert.equal(card.refs.versionValue.value, "tag:v2.0.0");
    });

    it("loads refs before the shared picker opens", async function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      const getInstalledMetadataResult3 = {
        name: "lazy-refs",
        version: "1.0.0",
        repository: "owner/lazy-refs",
        apmInstallSource: {
          type: "git",
          origin: "github.com/owner/lazy-refs",
          selector: { type: "tag", value: "v1.0.0" },
          sha: "a".repeat(40),
          updatePolicy: "tag",
        },
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult3,
      );
      const client = packageManager.getCatalogClient();
      const loadRefs = testContext.mock.method(client, "loadRefs", (pack) =>
        Promise.resolve({
          ...pack,
          refs: { defaultBranch: "main", tags: [{ name: "v1.0.0", sha: "a".repeat(40) }] },
        }),
      );

      card = new PackageCard(
        {
          name: "lazy-refs",
          version: "1.0.0",
          repository: "owner/lazy-refs",
          originKey: "github.com/owner/lazy-refs",
          status: "ready",
          engines: { lumine: "*" },
          apmInstallSource: {
            type: "git",
            origin: "github.com/owner/lazy-refs",
            selector: { type: "tag", value: "v1.0.0" },
            sha: "a".repeat(40),
            updatePolicy: "tag",
          },
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      // Installed cards have no ref index until the dropdown is opened.
      assert.equal(card.refs.versionValue.controller.element.getAttribute("role"), "combobox");
      assert.equal(card.pack.refs, undefined);

      await card.refs.versionValue.open();

      assert.ok(loadRefs.mock.callCount() > 0);
      const labels = card.refs.versionValue.items.map(({ label }) => label);
      assert.ok(labels.includes("@v1.0.0"));
      assert.ok(labels.includes("~main"));
      // The spinner is hidden again once loading finishes.
      assert.ok(card.refs.versionSpinner.classList.contains("hidden"));
    });

    it("reflects the installed branch, not the catalog tag, in the version selector", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      const getInstalledMetadataResult4 = {
        name: "invert-colors",
        version: "0.5.0",
        repository: "asiloisad/community-invert-colors",
        apmInstallSource: {
          type: "git",
          origin: "github.com/asiloisad/community-invert-colors",
          selector: { type: "branch", value: "master" },
          sha: "a".repeat(40),
          updatePolicy: "branch",
        },
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult4,
      );
      card = new PackageCard(
        {
          name: "invert-colors",
          version: "0.5.0",
          repository: "asiloisad/community-invert-colors",
          originKey: "github.com/asiloisad/community-invert-colors",
          status: "ready",
          selectedRef: { type: "latest", value: "v0.5.0" },
          resolvedSha: "b".repeat(40),
          refs: {
            latestStable: { name: "v0.5.0", sha: "b".repeat(40) },
            defaultBranch: "master",
            headSha: "a".repeat(40),
            tags: [{ name: "v0.5.0", sha: "b".repeat(40) }],
          },
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(card.refs.versionValue.value, "branch:master");
    });

    it("offers an update on the browse card when the installed branch HEAD advanced", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      const getInstalledMetadataResult5 = {
        name: "invert-colors",
        version: "0.5.0",
        repository: "asiloisad/community-invert-colors",
        apmInstallSource: {
          type: "git",
          origin: "github.com/asiloisad/community-invert-colors",
          selector: { type: "branch", value: "master" },
          sha: "a".repeat(40),
          updatePolicy: "branch",
        },
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult5,
      );
      card = new PackageCard(
        {
          name: "invert-colors",
          version: "0.5.0",
          repository: "asiloisad/community-invert-colors",
          originKey: "github.com/asiloisad/community-invert-colors",
          status: "ready",
          engines: { lumine: "*" },
          selectedRef: { type: "latest", value: "v0.5.0" },
          resolvedSha: "a".repeat(40),
          // A prior update check recorded that master advanced.
          latestSha: "b".repeat(40),
          refs: {
            defaultBranch: "master",
            headSha: "b".repeat(40),
            tags: [{ name: "v0.5.0", sha: "c".repeat(40) }],
          },
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(card.refs.versionValue.value, "branch:master");
      assert.equal(isDisplayed(card.refs.updateButton), true);
      assert.ok(card.refs.updateButton.textContent.includes("Update to"));
    });

    it("blocks a ref whose manifest renamed an already-installed origin", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      let installed = {
        name: "old-package-name",
        originKey: "github.com/owner/repo",
      };
      testContext.mock.method(packageManager, "findInstalledPackageByOrigin", () => installed);
      testContext.mock.method(packageManager, "install", () => {});
      card = new PackageCard(
        {
          name: "new-package-name",
          repository: "owner/repo",
          originKey: "github.com/owner/repo",
          status: "ready",
          engines: { lumine: "*" },
          resolvedSha: "a".repeat(40),
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.installButton), true);
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.equal(isDisplayed(card.refs.replaceButton), false);
      assert.ok(card.refs.originRenameWarning.textContent.includes("old-package-name"));
      assert.ok(card.refs.originRenameWarning.textContent.includes("new-package-name"));
      card.refs.installButton.click();
      assert.equal(packageManager.install.mock.callCount(), 0);

      installed = null;
      packageManager.emitPackageEvent("uninstalled", {
        name: "old-package-name",
        originKey: "github.com/owner/repo",
      });
      assert.ok(!card.refs.installButton.classList.contains("disabled"));
      assert.equal(isDisplayed(card.refs.originRenameWarning), false);
    });
  });

  it("shows the owner/repo reference so same-named packages are distinguishable", function (testContext) {
    setPackageStatusSpies(testContext, { installed: false, disabled: false });
    card = new PackageCard(
      { name: "twin", repository: "https://github.com/author-two/twin.git" },
      new SettingsView(),
      packageManager,
    );
    globalThis.attachToDOM(card.element);
    assert.equal(card.refs.repoLink.textContent, "author-two/twin");
  });

  it("shows complete catalog provenance and selector conflicts", function (testContext) {
    setPackageStatusSpies(testContext, { installed: false, disabled: false });
    card = new PackageCard(
      {
        name: "twin",
        repository: "author/twin",
        originKey: "github.com/author/twin",
        status: "ready",
        catalogSelectors: [
          { catalogSource: "first/catalog", selector: { type: "latest", value: null } },
          { catalogSource: "second/catalog", selector: { type: "branch", value: "Next" } },
        ],
        selectorConflict: true,
      },
      new SettingsView(),
      packageManager,
    );

    // Catalog provenance now lives in the repository hover tooltip.
    const tooltip = card.catalogTooltipLines().join(" ");
    assert.ok(tooltip.includes("first/catalog"));
    assert.ok(tooltip.includes("second/catalog (branch:Next)"));
    assert.ok(tooltip.includes("first catalog wins"));
  });

  it("lists every source with bold labels in the repo tooltip", function (testContext) {
    setPackageStatusSpies(testContext, { installed: false, disabled: false });
    card = new PackageCard(
      {
        name: "twin",
        repository: "author/twin",
        originKey: "github.com/author/twin",
        status: "ready",
        catalogSelectors: [
          { catalogSource: "owner/catalog", selector: { type: "latest", value: null } },
          { catalogSource: "other/catalog", selector: { type: "latest", value: null } },
        ],
      },
      new SettingsView(),
      packageManager,
    );

    const tooltip = card.catalogTooltipLines().join(" ");
    assert.ok(tooltip.includes("<strong>Origin:</strong>"));
    assert.ok(tooltip.includes("<strong>Catalogs:</strong>"));
    assert.ok(tooltip.includes("owner/catalog"));
    assert.ok(tooltip.includes("other/catalog"));
  });

  it("disables install with a hover note when no compatible version exists", function (testContext) {
    setPackageStatusSpies(testContext, { installed: false, disabled: false });
    testContext.mock.method(packageManager, "loadCompatiblePackageVersion", (name, cb) =>
      cb(null, {}),
    );
    card = new PackageCard(
      {
        name: "test-engines-package",
        repository: "owner/test-engines-package",
        engines: { lumine: ">=100.0.0" },
      },
      new SettingsView(),
      packageManager,
    );
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.installButton), true);
    assert.ok(card.refs.installButton.classList.contains("disabled"));
    assert.equal(card.installBlocked, true);
    assert.ok(card.installNoteTooltip);
    assert.equal(card.refs.packageMessage.textContent, "");
  });

  it("greys Install for an incompatible catalog card but keeps the version switchable", function (testContext) {
    setPackageStatusSpies(testContext, { installed: false, disabled: false });
    testContext.mock.method(packageManager, "loadCompatiblePackageVersion", () => {});
    card = new PackageCard(
      {
        name: "invert-colors",
        version: "0.5.0",
        repository: "asiloisad/community-invert-colors",
        originKey: "github.com/asiloisad/community-invert-colors",
        status: "ready",
        engines: { lumine: ">=100.0.0" },
        selectedRef: { type: "latest", value: "v0.5.0" },
        resolvedSha: "a".repeat(40),
        refs: {
          defaultBranch: "main",
          headSha: "a".repeat(40),
          tags: [{ name: "v0.5.0", sha: "a".repeat(40) }],
        },
      },
      new SettingsView(),
      packageManager,
    );
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.installButton), true);
    assert.ok(card.refs.installButton.classList.contains("disabled"));
    assert.equal(card.installBlocked, true);
    // The version selector still works, and the legacy registry is not queried.
    assert.equal(card.refs.versionValue.controller.element.getAttribute("role"), "combobox");
    assert.equal(packageManager.loadCompatiblePackageVersion.mock.callCount(), 0);
  });

  describe("the Git install version label", function () {
    const gitCard = (testContext, apmInstallSource) => {
      setPackageStatusSpies(testContext, { installed: true, disabled: false });
      const built = new PackageCard(
        {
          name: "git-package",
          version: "6.0.0",
          repository: "owner/git-package",
          apmInstallSource,
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(built.element);
      return built;
    };

    it("shows @tag when installed from a tag", function (testContext) {
      card = gitCard(testContext, {
        type: "git",
        selector: { type: "tag", value: "6.0.0" },
        version: "6.0.0",
        sha: "abcdef1234567890",
      });
      assert.equal(card.refs.versionValue.value, "tag:6.0.0");
      assert.equal(card.refs.versionValue.textContent, "@6.0.0");
    });

    it("shows @tag when installed from the latest tag", function (testContext) {
      card = gitCard(testContext, {
        type: "git",
        selector: { type: "latest", value: "6.0.0" },
        version: "6.0.0",
        sha: "abcdef1234567890",
      });
      assert.equal(card.refs.versionValue.textContent, "@6.0.0");
    });

    it("shows #<commit>~branch when installed from a branch", function (testContext) {
      card = gitCard(testContext, {
        type: "git",
        selector: { type: "branch", value: "develop" },
        sha: "abcdef1234567890",
      });
      assert.equal(card.refs.versionValue.value, "branch:develop");
      assert.equal(card.refs.versionValue.textContent, "#abcdef12~develop");
    });

    it("shows #<commit> when installed from a commit", function (testContext) {
      card = gitCard(testContext, {
        type: "git",
        selector: { type: "commit", value: "abcdef1234567890" },
        sha: "abcdef1234567890",
      });
      assert.equal(card.refs.versionValue.textContent, "#abcdef12");
    });

    it("shows #<commit> for a legacy install without a selector", function (testContext) {
      card = gitCard(testContext, { type: "git", sha: "abcdef1234567890" });
      assert.equal(card.refs.versionValue.textContent, "#abcdef12");
    });
  });

  describe("when a different package with the same name is being installed", function () {
    const emitFor = (event) =>
      packageManager.emitter.emit(event, {
        pack: { name: "hydrogen-next", installSource: "lumine-code/hydrogen-next" },
      });

    beforeEach(function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      card = new PackageCard(
        {
          name: "hydrogen-next",
          version: "4.14.1",
          repository: "asiloisad/community-hydrogen-next",
          engines: { lumine: "*" },
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
    });

    it("disables this card's install button instead of showing the spinner", function () {
      emitFor("package-installing");
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.ok(!card.refs.installButton.classList.contains("is-installing"));
      assert.equal(card.installBlocked, true);
    });

    it("does not claim a same-named event that carries no origin", function () {
      // The event pack has no recorded origin while this card does; a shared name
      // alone must not make this card show its own install spinner for what is an
      // unrelated (e.g. bundled or hand-placed) package.
      packageManager.emitter.emit("package-installing", { pack: { name: "hydrogen-next" } });
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.ok(!card.refs.installButton.classList.contains("is-installing"));
      assert.equal(card.installBlocked, true);
    });

    it("reverts to installable if that install fails", function () {
      emitFor("package-installing");
      assert.ok(card.refs.installButton.classList.contains("disabled"));

      emitFor("package-install-failed");
      assert.ok(!card.refs.installButton.classList.contains("disabled"));
      assert.equal(card.installBlocked, false);
    });

    it("moves to the conflict state if that install succeeds", function (testContext) {
      emitFor("package-installing");
      PackageCard.prototype.isInstalled.mock.restore();
      testContext.mock.method(PackageCard.prototype, "isInstalled", () => true);
      const getInstalledMetadataResult6 = {
        name: "hydrogen-next",
        apmInstallSource: { type: "git", source: "lumine-code/hydrogen-next" },
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult6,
      );

      emitFor("package-installed");
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.equal(isDisplayed(card.refs.uninstallButton), false);
      assert.ok(card.installNoteTooltip);
    });
  });

  describe("when an installed package only shares its name with the card's package", function () {
    it("identifies the install by apmInstallSource, not the package.json repository", function (testContext) {
      // A fork installed from lumine-code/hydrogen-next whose package.json still
      // points repository at the upstream it was forked from. A card for that
      // upstream must still be treated as a *different* package (conflict), and
      // only the card matching the real install source is "installed".
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: true });
      const getInstalledMetadataResult7 = {
        name: "hydrogen-next",
        repository: "https://github.com/asiloisad/community-hydrogen-next",
        apmInstallSource: {
          type: "git",
          source: "lumine-code/hydrogen-next",
          repository: "lumine-code/hydrogen-next",
        },
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult7,
      );

      const upstreamCard = new PackageCard(
        { name: "hydrogen-next", repository: "asiloisad/community-hydrogen-next" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(upstreamCard.element);
      assert.ok(upstreamCard.refs.installButton.classList.contains("disabled"));
      assert.ok(upstreamCard.installNoteTooltip);

      card = new PackageCard(
        { name: "hydrogen-next", repository: "lumine-code/hydrogen-next" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.ok(!card.refs.installButton.classList.contains("disabled"));

      upstreamCard.destroy();
    });

    it("offers Replace instead of Install, with an explanatory tooltip", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: true });
      const getInstalledMetadataResult8 = {
        name: "shared-name",
        repository: "https://github.com/someone-else/shared-name.git",
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult8,
      );
      card = new PackageCard(
        { name: "shared-name", repository: "catalog-owner/shared-name" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.installButton), false);
      assert.equal(isDisplayed(card.refs.replaceButton), true);
      assert.equal(isDisplayed(card.refs.uninstallButton), false);
      assert.equal(isDisplayed(card.refs.settingsButton), false);
      assert.ok(card.installNoteTooltip);
    });

    it("does not install while in the conflict state", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: true });
      const getInstalledMetadataResult9 = {
        name: "shared-name",
        repository: "https://github.com/someone-else/shared-name.git",
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult9,
      );
      testContext.mock.method(packageManager, "install", () => {});
      card = new PackageCard(
        { name: "shared-name", repository: "catalog-owner/shared-name" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      card.refs.installButton.click();
      assert.equal(packageManager.install.mock.callCount(), 0);
    });

    it("re-enables the install button once the origin no longer conflicts", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: true });
      const getInstalledMetadataResult10 = {
        name: "shared-name",
        repository: "https://github.com/someone-else/shared-name.git",
      };
      const metadataSpy = testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult10,
      );
      card = new PackageCard(
        { name: "shared-name", repository: "catalog-owner/shared-name" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.ok(card.refs.installButton.classList.contains("disabled"));

      // The conflicting package is uninstalled; the origin no longer clashes.
      const mockResult = {
        name: "shared-name",
        repository: "https://github.com/catalog-owner/shared-name.git",
      };
      metadataSpy.mock.mockImplementation(() => mockResult);
      card.updateInterfaceState();
      assert.ok(!card.refs.installButton.classList.contains("disabled"));
      assert.equal(card.installNoteTooltip, null);
    });

    it("shows the regular installed state when the origins match", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      const getInstalledMetadataResult11 = {
        name: "shared-name",
        repository: "https://github.com/catalog-owner/shared-name.git",
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult11,
      );
      card = new PackageCard(
        { name: "shared-name", repository: "catalog-owner/shared-name@1.2.0" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(card.refs.packageMessage.textContent, "");
    });

    it("offers Replace when the name matches a bundled package from another origin", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      const getInstalledMetadataResult12 = {
        name: "search-panel",
        repository: "https://github.com/lumine-code/lumine.git",
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult12,
      );
      card = new PackageCard(
        { name: "search-panel", repository: "impostor-dev/search-panel" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.installButton), false);
      assert.equal(isDisplayed(card.refs.replaceButton), true);
      assert.equal(card.refs.replaceButton.textContent, "Replace");
      assert.ok(card.installNoteTooltip);
    });

    it("keeps the Uninstall button on a installed package overriding a bundled name", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      testContext.mock.method(
        lumine.packages,
        "isBundledPackage",
        (name) => name === "fuzzy-explorer",
      );
      testContext.mock.method(PackageCard.prototype, "getInstalledMetadata", () => null);
      card = new PackageCard(
        {
          name: "fuzzy-explorer",
          version: "0.3.4",
          repository: "asiloisad/community-fuzzy-explorer",
          path: "/tmp/.lumine/packages/fuzzy-explorer",
          apmInstallSource: {
            type: "git",
            origin: "github.com/asiloisad/community-fuzzy-explorer",
            sha: "a".repeat(40),
            selector: { type: "tag", value: "v0.3.4" },
          },
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.ok(!card.element.classList.contains("is-shadowed"));
    });

    it("keeps the Uninstall button on a linked copy of a bundled name", function (testContext) {
      // Linked or copied in by hand, so there is no install receipt to go by:
      // what makes this a real install is the directory it was found in.
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      testContext.mock.method(lumine.packages, "isBundledPackage", (name) => name === "about");
      testContext.mock.method(PackageCard.prototype, "getInstalledMetadata", () => null);
      card = new PackageCard(
        {
          name: "about",
          version: "1.0.0",
          path: "/tmp/.lumine/packages/about",
          directoryName: "about",
          tier: "installed",
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(card.isBundledInstance(), false);
    });

    it("keeps the bundled copy of that name un-uninstallable", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      testContext.mock.method(lumine.packages, "isBundledPackage", (name) => name === "about");
      card = new PackageCard(
        { name: "about", version: "1.0.0", tier: "bundled", packageKind: "builtin" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), false);
      assert.equal(card.isBundledInstance(), true);
    });

    it("renders an overridden bundled package as a greyed-out informational card", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: true });
      testContext.mock.method(lumine.packages, "isBundledPackage", () => true);
      card = new PackageCard(
        {
          name: "fuzzy-explorer",
          version: "0.3.4",
          repository: "lumine-code/lumine",
          packageKind: "builtin",
          isShadowed: true,
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.ok(card.element.classList.contains("is-shadowed"));
      // Settings + Disable are shown but inert; no Install/Update/Uninstall/Override.
      assert.equal(isDisplayed(card.refs.settingsButton), true);
      assert.equal(card.refs.settingsButton.disabled, true);
      assert.equal(isDisplayed(card.refs.enablementButton), true);
      assert.equal(card.refs.enablementButton.disabled, true);
      assert.equal(isDisplayed(card.refs.installButton), false);
      assert.equal(isDisplayed(card.refs.uninstallButton), false);
      // A reported update must not turn the informational card into an updater.
      card.displayAvailableUpdate("1.0.0");
      assert.equal(isDisplayed(card.refs.updateButton), false);
    });

    it("blocks Override until the conflicting installed card validates", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      const getInstalledMetadataResult13 = {
        name: "search-panel",
        repository: "https://github.com/lumine-code/lumine.git",
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult13,
      );
      card = new PackageCard(
        {
          name: "search-panel",
          repository: "impostor-dev/search-panel",
          originKey: "github.com/impostor-dev/search-panel",
          status: "error",
          error: "Manifest validation failed.",
        },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.installButton), true);
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.equal(isDisplayed(card.refs.replaceButton), false);
      assert.ok(card.installNote.includes("Manifest validation failed"));
    });

    it("does not open the installed package's settings from a conflicting card", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: true });
      const getInstalledMetadataResult14 = {
        name: "shared-name",
        repository: "https://github.com/someone-else/shared-name.git",
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult14,
      );
      const settingsView = new SettingsView();
      testContext.mock.method(settingsView, "showPanel", () => {});
      card = new PackageCard(
        { name: "shared-name", repository: "catalog-owner/shared-name" },
        settingsView,
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      card.element.click();
      assert.equal(settingsView.showPanel.mock.callCount(), 0);
    });

    it("offers an update when the same package is installed with an older version", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      const getInstalledMetadataResult15 = {
        name: "shared-name",
        version: "1.0.0",
        repository: "https://github.com/user/shared-name.git",
        apmInstallSource: { type: "git", source: "user/shared-name", sha: "abc123def456" },
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult15,
      );
      card = new PackageCard(
        { name: "shared-name", version: "1.2.0", repository: "user/shared-name" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.updateButton), true);
      assert.ok(card.refs.updateButton.textContent.includes("Update to 1.2.0"));
      assert.equal(isDisplayed(card.refs.installButton), false);
      assert.equal(card.pack.apmInstallSource.source, "user/shared-name");
    });

    it("shows no update when the installed version matches the catalog version", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      const getInstalledMetadataResult16 = {
        name: "shared-name",
        version: "1.2.0",
        repository: "https://github.com/user/shared-name.git",
        apmInstallSource: { type: "git", source: "user/shared-name", sha: "abc123def456" },
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult16,
      );
      card = new PackageCard(
        { name: "shared-name", version: "1.2.0", repository: "user/shared-name" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.updateButton), false);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
    });

    it("treats an installed package without origin information as the same package", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      const getInstalledMetadataResult17 = { name: "shared-name" };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult17,
      );
      card = new PackageCard(
        { name: "shared-name", repository: "catalog-owner/shared-name" },
        new SettingsView(),
        packageManager,
      );
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(card.refs.packageMessage.textContent, "");
    });
  });

  it("displays the new version in the update button", function (testContext) {
    setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: true });
    card = new PackageCard(
      { name: "search-panel", version: "1.0.0", latestVersion: "1.2.0" },
      new SettingsView(),
      packageManager,
    );
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.updateButton), true);
    assert.ok(card.refs.updateButton.textContent.includes("Update to 1.2.0"));
  });

  it("displays the new version in the update button when the package is disabled", function (testContext) {
    setPackageStatusSpies(testContext, { installed: true, disabled: true, hasSettings: true });
    card = new PackageCard(
      { name: "search-panel", version: "1.0.0", latestVersion: "1.2.0" },
      new SettingsView(),
      packageManager,
    );
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.updateButton), true);
    assert.ok(card.refs.updateButton.textContent.includes("Update to 1.2.0"));
  });

  it("offers Update and previews the selected version's description on an installed card", async (testContext) => {
    setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
    const inspectPackageUpdateResult = Promise.resolve({
      name: "git-package",
      version: "2.0.0",
      description: "Two point oh",
    });
    testContext.mock.method(
      packageManager,
      "inspectPackageUpdate",
      () => inspectPackageUpdateResult,
    );
    card = new PackageCard(
      {
        name: "git-package",
        version: "1.0.0",
        description: "One point oh",
        repository: "owner/git-package",
        apmInstallSource: {
          type: "git",
          origin: "github.com/owner/git-package",
          selector: { type: "tag", value: "v1.0.0" },
          sha: "a".repeat(40),
        },
        refs: {
          defaultBranch: "main",
          headSha: "c".repeat(40),
          tags: [
            { name: "v2.0.0", sha: "b".repeat(40) },
            { name: "v1.0.0", sha: "a".repeat(40) },
          ],
        },
      },
      new SettingsView(),
      packageManager,
    );
    globalThis.attachToDOM(card.element);
    assert.equal(card.refs.packageDescription.textContent, "One point oh");

    card.applyInstalledVersionSelection({ type: "tag", value: "v2.0.0" });

    // Synchronously flips to an update targeting the selected commit.
    assert.equal(isDisplayed(card.refs.updateButton), true);
    assert.ok(card.refs.updateButton.textContent.includes("Update to 2.0.0"));
    assert.equal(card.pack.latestSha, "b".repeat(40));
    const previewArgs = packageManager.inspectPackageUpdate.mock.calls.at(-1).arguments;
    assert.equal(previewArgs[1], "b".repeat(40));
    assert.deepEqual(previewArgs[2], { type: "tag", value: "v2.0.0" });

    // The description is previewed from the selected version's manifest.
    await conditionPromise(() => card.refs.packageDescription.textContent === "Two point oh");

    // Selecting the installed version again clears the update and restores it.
    card.applyInstalledVersionSelection({ type: "tag", value: "v1.0.0" });
    assert.equal(isDisplayed(card.refs.updateButton), false);
    assert.equal(card.refs.packageDescription.textContent, "One point oh");
  });

  it("shows a badge", function (testContext) {
    const pack = {
      badges: [
        {
          link: "https://example.com",
          title: "Archived",
          text: "Source code has been archived",
          type: "warn",
        },
      ],
      name: "something",
      version: "1.0.0",
      latestVersion: "1.0.0",
    };
    card = new PackageCard(pack, new SettingsView(), packageManager);

    testContext.mock.method(lumine.shell, "openExternal", () => {});
    globalThis.attachToDOM(card.element);
    const badge = card.element.querySelector(".package-badge-dot");
    assert.ok(badge instanceof HTMLElement);
    assert.ok(badge.classList.contains("badge-dot-warn"));
    badge?.click();
    assert.ok(
      lumine.shell.openExternal.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["https://example.com"]),
      ),
    );
  });

  describe("when the package is not installed", function () {
    it("shows the settings, uninstall, and disable buttons", function () {
      const pack = {
        name: "some-package",
        version: "0.1.0",
        repository: "http://github.com/omgwow/some-package",
      };
      card = new PackageCard(pack, new SettingsView(), packageManager);

      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.installButtonGroup), true);
      assert.equal(isDisplayed(card.refs.updateButtonGroup), false);
      assert.equal(isDisplayed(card.refs.packageActionButtonGroup), false);
    });

    it("can be installed if currently not installed", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      testContext.mock.method(packageManager, "install", () => {});

      card = new PackageCard(
        { name: "test-package", engines: { lumine: "*" } },
        new SettingsView(),
        packageManager,
      );
      assert.notEqual(card.refs.installButton.style.display, "none");
      assert.equal(card.refs.uninstallButton.style.display, "none");
      card.refs.installButton.click();
      assert.ok(packageManager.install.mock.callCount() > 0);
    });

    it("can be installed if currently not installed and package latest release engine match lumine version", function (testContext) {
      testContext.mock.method(packageManager, "install", () => {});
      testContext.mock.method(
        packageManager,
        "loadCompatiblePackageVersion",
        function (packageName, callback) {
          const pack = {
            name: packageName,
            version: "0.1.0",
            engines: {
              lumine: ">0.50.0",
            },
          };

          return callback(null, pack);
        },
      );

      setPackageStatusSpies(testContext, { installed: false, disabled: false });

      card = new PackageCard(
        {
          name: "test-package",
          version: "0.1.0",
          engines: {
            lumine: ">0.50.0",
          },
        },
        new SettingsView(),
        packageManager,
      );

      // In that case there's no need to make a request to get all the versions
      assert.equal(packageManager.loadCompatiblePackageVersion.mock.callCount(), 0);

      assert.notEqual(card.refs.installButton.style.display, "none");
      assert.equal(card.refs.uninstallButton.style.display, "none");
      card.refs.installButton.click();
      assert.ok(packageManager.install.mock.callCount() > 0);
      assert.deepEqual(packageManager.install.mock.calls.at(-1).arguments[0], {
        name: "test-package",
        version: "0.1.0",
        engines: {
          lumine: ">0.50.0",
        },
      });
    });

    it("can be installed with a previous version whose engine match the current lumine version", function (testContext) {
      testContext.mock.method(packageManager, "install", () => {});
      testContext.mock.method(
        packageManager,
        "loadCompatiblePackageVersion",
        function (packageName, callback) {
          const pack = {
            name: packageName,
            version: "0.0.1",
            engines: {
              lumine: ">0.50.0",
            },
          };

          return callback(null, pack);
        },
      );

      setPackageStatusSpies(testContext, { installed: false, disabled: false });

      card = new PackageCard(
        {
          name: "test-package",
          version: "0.1.0",
          engines: {
            lumine: ">99.0.0",
          },
        },
        new SettingsView(),
        packageManager,
      );

      assert.notEqual(card.refs.installButton.style.display, "none");
      assert.ok(!card.refs.installButton.classList.contains("disabled"));
      assert.equal(card.refs.uninstallButton.style.display, "none");
      assert.equal(card.refs.versionValue.textContent, "0.0.1");
      assert.ok(card.refs.versionValue.classList.contains("text-warning"));
      // The compatibility note is shown as a hover tooltip, not inline text.
      assert.equal(card.installBlocked, false);
      assert.ok(card.installNoteTooltip);
      card.refs.installButton.click();
      assert.ok(packageManager.install.mock.callCount() > 0);
      assert.deepEqual(packageManager.install.mock.calls.at(-1).arguments[0], {
        name: "test-package",
        version: "0.0.1",
        engines: {
          lumine: ">0.50.0",
        },
      });
    });

    it("can't be installed if there is no version compatible with the current lumine version", function (testContext) {
      testContext.mock.method(
        packageManager,
        "loadCompatiblePackageVersion",
        function (packageName, callback) {
          const pack = { name: packageName };

          return callback(null, pack);
        },
      );

      setPackageStatusSpies(testContext, { installed: false, disabled: false });

      const pack = {
        name: "test-package",
        engines: {
          lumine: ">=99.0.0",
        },
      };
      card = new PackageCard(pack, new SettingsView(), packageManager);
      globalThis.attachToDOM(card.element);

      // Install stays visible but disabled, with the reason shown on hover.
      assert.equal(isDisplayed(card.refs.installButton), true);
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.equal(card.installBlocked, true);
      assert.ok(card.installNoteTooltip);
      assert.equal(isDisplayed(card.refs.packageActionButtonGroup), false);
      assert.ok(card.refs.versionValue.classList.contains("text-error"));
    });
  });

  describe("when the package is installed", function () {
    beforeEach(async () => {
      lumine.packages.loadPackage(
        path.join(__dirname, "../../spec/fixtures", "package-with-config"),
      );
      await conditionPromise(() => lumine.packages.isPackageLoaded("package-with-config") === true);
    });

    it("can be disabled if installed", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false });
      const disablePackageResult = Promise.resolve();
      testContext.mock.method(lumine.packages, "disablePackage", () => disablePackageResult);

      card = new PackageCard({ name: "test-package" }, new SettingsView(), packageManager);
      assert.equal(
        card.refs.enablementButton.querySelector(".disable-text").textContent,
        "Disable",
      );
      card.refs.enablementButton.click();
      assert.ok(lumine.packages.disablePackage.mock.callCount() > 0);
    });

    it("reports a package enablement failure", async function (testContext) {
      const error = new Error("deactivation failed");
      setPackageStatusSpies(testContext, { installed: true, disabled: false });
      const disablePackageResult2 = Promise.reject(error);
      testContext.mock.method(lumine.packages, "disablePackage", () => disablePackageResult2);
      testContext.mock.method(lumine.notifications, "addError", () => {});

      card = new PackageCard({ name: "test-package" }, new SettingsView(), packageManager);
      card.refs.enablementButton.click();
      await Promise.resolve();

      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          lumine.notifications.addError.mock.calls,
          [
            "Unable to change test-package",
            {
              detail: error.message,
              dismissable: true,
            },
          ],
        ),
      );
    });

    it("can be updated", async (testContext) => {
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      pack.latestVersion = "1.1.0";
      pack.latestSha = "abcdef1234567890";
      pack.apmInstallSource = {
        type: "git",
        source: "example/package-with-config",
        sha: pack.latestSha,
      };
      let packageUpdated = false;

      packageManager.on("package-updated", () => (packageUpdated = true));
      // installGitHubPackage resolves with the installed package's metadata,
      // which carries the apmInstallSource (and thus the origin) — mirror that so
      // the "updated" event is recognized as this card's own package.
      const installGitHubPackageResult = Promise.resolve({
        name: "package-with-config",
        apmInstallSource: { type: "git", source: "example/package-with-config" },
      });
      testContext.mock.method(
        packageManager,
        "installGitHubPackage",
        () => installGitHubPackageResult,
      );

      const originalLoadPackage = lumine.packages.loadPackage;
      testContext.mock.method(lumine.packages, "loadPackage", () =>
        originalLoadPackage.call(
          lumine.packages,
          path.join(__dirname, "../../spec/fixtures", "package-with-config"),
        ),
      );

      card = new PackageCard(pack, new SettingsView(), packageManager);
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.updateButton), true);

      card.update().catch(() => {});

      await conditionPromise(() => packageUpdated);

      assert.equal(isDisplayed(card.refs.updateButton), false);
    });

    for (const clickButton of [false, true]) {
      it(`handles an update failure ${clickButton ? "from the update button" : "for an awaiting caller"}`, async (testContext) => {
        const pack = lumine.packages.getLoadedPackage("package-with-config");
        pack.latestVersion = "1.1.0";
        pack.latestSha = "abcdef1234567890";
        pack.apmInstallSource = {
          type: "git",
          source: "example/package-with-config",
          sha: pack.latestSha,
        };
        let updateFailed = false;

        packageManager.on("package-update-failed", () => (updateFailed = true));
        const error = new Error("boom");
        testContext.mock.method(packageManager, "installGitHubPackage", () =>
          Promise.reject(error),
        );
        const checkNativeBuildToolsResult = Promise.resolve();
        testContext.mock.method(
          packageManager,
          "checkNativeBuildTools",
          () => checkNativeBuildToolsResult,
        );
        testContext.mock.method(lumine.notifications, "addError", () => {});
        testContext.mock.method(lumine.notifications, "addSuccess", () => {});
        testContext.mock.method(console, "error", () => {});

        const originalLoadPackage = lumine.packages.loadPackage;
        testContext.mock.method(lumine.packages, "loadPackage", () =>
          originalLoadPackage.call(
            lumine.packages,
            path.join(__dirname, "../../spec/fixtures", "package-with-config"),
          ),
        );

        const settingsView = new SettingsView({ packageManager });
        card = new PackageCard(pack, settingsView, packageManager);
        globalThis.attachToDOM(card.element);
        assert.equal(isDisplayed(card.refs.updateButton), true);

        const unhandledRejections = [];
        const onUnhandledRejection = (event) => unhandledRejections.push(event.reason);
        window.addEventListener("unhandledrejection", onUnhandledRejection);
        try {
          if (clickButton) {
            card.refs.updateButton.click();
            await conditionPromise(() => updateFailed);
          } else {
            await assert.rejects(
              card.update(),
              (
                (expected) => (error) =>
                  isDeepStrictEqual(error, expected)
              )(error),
            );
          }
          // Let the browser report rejected promises that have no observer.
          await new Promise((resolve) => setTimeout(resolve, 100));
          assert.deepEqual(unhandledRejections, []);
          assert.equal(updateFailed, true);
          assert.equal(isDisplayed(card.refs.updateButton), true);
          assert.equal(card.refs.updateButton.disabled, false);
          assert.deepEqual(
            lumine.notifications.addError.mock.calls.map((call) => call.arguments),
            [
              [
                "Package update failed",
                {
                  dismissable: true,
                  detail: error.message,
                  stack: error.stack,
                },
              ],
            ],
          );
          assert.equal(lumine.notifications.addSuccess.mock.callCount(), 0);
        } finally {
          window.removeEventListener("unhandledrejection", onUnhandledRejection);
          settingsView.destroy();
        }
      });
    }

    it("does not error when attempting to update without any update available", async (testContext) => {
      // While this cannot be done through the package card UI,
      // updates can still be triggered through the Updates panel's Update All button
      // https://github.com/atom/settings-view/issues/879

      const pack = lumine.packages.getLoadedPackage("package-with-config");

      const originalLoadPackage = lumine.packages.loadPackage;
      testContext.mock.method(lumine.packages, "loadPackage", () =>
        originalLoadPackage.call(
          lumine.packages,
          path.join(__dirname, "../../spec/fixtures", "package-with-config"),
        ),
      );

      card = new PackageCard(pack, new SettingsView(), packageManager);
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.updateButton), false);

      await card.update();

      assert.equal(isDisplayed(card.refs.updateButton), false);
    });

    it("will stay disabled after an update", async (testContext) => {
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      pack.latestVersion = "1.1.0";
      pack.latestSha = "abcdef1234567890";
      pack.apmInstallSource = {
        type: "git",
        source: "example/package-with-config",
        sha: pack.latestSha,
      };
      let packageUpdated = false;

      packageManager.on("package-updated", () => (packageUpdated = true));
      // See "can be updated": the resolved pack keeps its apmInstallSource/origin.
      const installGitHubPackageResult2 = Promise.resolve({
        name: "package-with-config",
        apmInstallSource: { type: "git", source: "example/package-with-config" },
      });
      testContext.mock.method(
        packageManager,
        "installGitHubPackage",
        () => installGitHubPackageResult2,
      );

      const originalLoadPackage = lumine.packages.loadPackage;
      testContext.mock.method(lumine.packages, "loadPackage", () =>
        originalLoadPackage.call(
          lumine.packages,
          path.join(__dirname, "../../spec/fixtures", "package-with-config"),
        ),
      );

      pack.disable();
      card = new PackageCard(pack, new SettingsView(), packageManager);
      assert.equal(lumine.packages.isPackageDisabled("package-with-config"), true);
      card.update();

      await conditionPromise(() => packageUpdated);

      assert.equal(lumine.packages.isPackageDisabled("package-with-config"), true);
    });

    it("is uninstalled when the uninstallButton is clicked", async (testContext) => {
      setPackageStatusSpies(testContext, { installed: true, disabled: false });

      let [uninstallCallback] = [];
      testContext.mock.method(packageManager, "install");
      testContext.mock.method(packageManager, "uninstall", function (pack, callback) {
        packageManager.emitPackageEvent("uninstalling", pack);
        uninstallCallback = function () {
          if (typeof callback === "function") {
            callback();
          }
          packageManager.emitPackageEvent("uninstalled", pack);
        };
      });

      const pack = lumine.packages.getLoadedPackage("package-with-config");
      card = new PackageCard(pack, new SettingsView(), packageManager);
      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(isDisplayed(card.refs.enablementButton), true);
      card.refs.uninstallButton.click();

      assert.equal(card.refs.uninstallButton.disabled, true);
      assert.equal(card.refs.enablementButton.disabled, true);
      assert.ok(card.refs.uninstallButton.classList.contains("is-uninstalling"));

      assert.ok(packageManager.uninstall.mock.callCount() > 0);
      assert.deepEqual(
        packageManager.uninstall.mock.calls.at(-1).arguments[0].name,
        "package-with-config",
      );

      PackageCard.prototype.isInstalled.mock.restore();
      testContext.mock.method(PackageCard.prototype, "isInstalled", () => false);
      uninstallCallback(0, "", "");

      await timeoutPromise(1);
      assert.equal(card.refs.uninstallButton.disabled, false);
      assert.ok(!card.refs.uninstallButton.classList.contains("is-uninstalling"));
      assert.equal(isDisplayed(card.refs.installButtonGroup), true);
      assert.equal(isDisplayed(card.refs.updateButtonGroup), false);
      assert.equal(isDisplayed(card.refs.packageActionButtonGroup), false);
    });

    it("shows the settings, uninstall, and enable buttons when disabled", function (testContext) {
      lumine.config.set("package-with-config.setting", "something");
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      testContext.mock.method(lumine.packages, "isPackageDisabled", () => true);
      card = new PackageCard(pack, new SettingsView(), packageManager);
      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.updateButtonGroup), false);
      assert.equal(isDisplayed(card.refs.installButtonGroup), false);

      assert.equal(isDisplayed(card.refs.settingsButton), true);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(isDisplayed(card.refs.enablementButton), true);
      assert.equal(card.refs.enablementButton.textContent, "Enable");
    });

    it("shows the settings, uninstall, and disable buttons", function () {
      lumine.config.set("package-with-config.setting", "something");
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      card = new PackageCard(pack, new SettingsView(), packageManager);

      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.updateButtonGroup), false);
      assert.equal(isDisplayed(card.refs.installButtonGroup), false);

      assert.equal(isDisplayed(card.refs.settingsButton), true);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(isDisplayed(card.refs.enablementButton), true);
      assert.equal(card.refs.enablementButton.textContent, "Disable");
    });

    it("does not show the settings button when there are no settings", function (testContext) {
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      testContext.mock.method(PackageCard.prototype, "hasSettings", () => false);
      card = new PackageCard(pack, new SettingsView(), packageManager);

      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.settingsButton), false);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(isDisplayed(card.refs.enablementButton), true);
      assert.equal(card.refs.enablementButton.textContent, "Disable");
    });
  });

  describe("when a catalog record failed hydration for an installed package", function () {
    // The bare record a failed fetch leaves in the catalog: no manifest fields.
    const brokenRecord = () => ({
      name: "x-pkg",
      originKey: "github.com/lumine-code/x-pkg",
      repository: "lumine-code/x-pkg",
      installSource: "lumine-code/x-pkg",
      unverifiedName: true,
      status: "error",
      error: "Package repository origin does not match install origin.",
    });

    beforeEach(function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      const getInstalledMetadataResult18 = {
        name: "x-pkg",
        version: "1.2.3",
        description: "Colors the cursor.",
        license: "MIT",
        repository: "https://github.com/lumine-code/x-pkg",
      };
      testContext.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => getInstalledMetadataResult18,
      );
    });

    it("fills the card from the installed package's metadata", function () {
      card = new PackageCard(brokenRecord(), new SettingsView(), packageManager);
      globalThis.attachToDOM(card.element);

      assert.equal(card.refs.packageDescription.textContent, "Colors the cursor.");
      assert.equal(card.refs.versionValue.textContent, "1.2.3");
      assert.equal(card.element.querySelector(".package-license").textContent, "MIT");
    });

    it("does not adopt local metadata for a same-named package from another origin", function () {
      const mockResult2 = {
        name: "x-pkg",
        version: "9.9.9",
        description: "An unrelated package.",
        apmInstallSource: { type: "git", origin: "github.com/someone-else/x-pkg" },
      };
      PackageCard.prototype.getInstalledMetadata.mock.mockImplementation(() => mockResult2);
      card = new PackageCard(brokenRecord(), new SettingsView(), packageManager);
      globalThis.attachToDOM(card.element);

      assert.equal(card.refs.packageDescription.textContent, "");
      assert.equal(card.refs.versionValue.textContent, "");
    });
  });

  describe("status dot", function () {
    it("shows an error dot for a record whose catalog fetch failed", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      card = new PackageCard(
        {
          name: "x-pkg",
          originKey: "github.com/lumine-code/x-pkg",
          repository: "lumine-code/x-pkg",
          status: "error",
          error: "boom",
        },
        new SettingsView(),
        packageManager,
      );
      const dot = card.refs.badges.querySelector(".package-badge-dot");
      assert.notEqual(dot, null);
      assert.equal(dot.classList.contains("badge-dot-error"), true);
    });

    it("shows a warning dot for a stale record", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      card = new PackageCard(
        {
          name: "x-pkg",
          originKey: "github.com/lumine-code/x-pkg",
          repository: "lumine-code/x-pkg",
          version: "1.0.0",
          status: "stale",
          error: "boom",
        },
        new SettingsView(),
        packageManager,
      );
      const dot = card.refs.badges.querySelector(".package-badge-dot");
      assert.notEqual(dot, null);
      assert.equal(dot.classList.contains("badge-dot-stale"), true);
    });

    it("shows no dot for a healthy record", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      card = new PackageCard(
        { name: "x-pkg", repository: "owner/x-pkg", version: "1.0.0", status: "ready" },
        new SettingsView(),
        packageManager,
      );
      assert.equal(card.refs.badges.querySelector(".package-badge-dot"), null);
    });

    it("shows a warning dot for an install-origin mismatch", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      card = new PackageCard(
        {
          name: "x-pkg",
          repository: "owner/x-pkg",
          version: "1.0.0",
          originWarning: "Package repository origin is missing or mismatched.",
        },
        new SettingsView(),
        packageManager,
      );
      const badge = card.badgeViews.find((view) => view.badge.title === "Origin");
      assert.ok(badge);
      assert.equal(badge.badge.type, "origin");
      assert.ok(badge.badge.text.includes("missing or mismatched"));
    });

    it("shows the selector-conflict dot when catalogs disagree", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      card = new PackageCard(
        {
          name: "x-pkg",
          repository: "owner/x-pkg",
          version: "1.0.0",
          status: "ready",
          selectorConflict: true,
        },
        new SettingsView(),
        packageManager,
      );
      const badge = card.badgeViews.find((view) => view.badge.title === "Selector conflict");
      assert.ok(badge);
      assert.equal(badge.badge.type, "selector");
    });

    it("shows the shadowed dot naming the copy that loads instead", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      card = new PackageCard(
        {
          name: "x-pkg",
          repository: "owner/x-pkg",
          version: "1.0.0",
          isShadowed: true,
          shadowedBy: { name: "x-pkg", dirname: "my-checkout", tier: "dev" },
        },
        new SettingsView(),
        packageManager,
      );
      const badge = card.badgeViews.find((view) => view.badge.title === "Shadowed");
      assert.ok(badge);
      assert.equal(badge.badge.type, "shadowed");
      assert.ok(badge.badge.text.includes("my-checkout"));
    });

    it("shows the source dot on a bundled package running from the source checkout", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      card = new PackageCard(
        {
          name: "tabs",
          version: "1.0.0",
          tier: "bundled",
          // What the loader reports while the editor runs from its repository
          // rather than from a build.
          isBundled: false,
          path: path.join("checkout", "packages", "tabs"),
        },
        new SettingsView(),
        packageManager,
      );
      const badge = card.badgeViews.find((view) => view.badge.title === "From the source checkout");
      assert.ok(badge);
      assert.equal(badge.badge.type, "source");
      assert.ok(badge.badge.text.includes(path.join("packages", "tabs")));
    });

    it("shows no source dot for a bundled package in a build", function (testContext) {
      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      card = new PackageCard(
        { name: "tabs", version: "1.0.0", tier: "bundled", isBundled: true },
        new SettingsView(),
        packageManager,
      );
      assert.equal(
        card.badgeViews.find((view) => view.badge.title === "From the source checkout"),
        undefined,
      );
    });

    it("shows every applicable dot at once", function (testContext) {
      setPackageStatusSpies(testContext, { installed: false, disabled: false });
      card = new PackageCard(
        {
          name: "x-pkg",
          repository: "owner/x-pkg",
          version: "1.0.0",
          status: "stale",
          error: "boom",
          originWarning: "installed from a different repository",
          selectorConflict: true,
        },
        new SettingsView(),
        packageManager,
      );
      const titles = card.badgeViews.map((view) => view.badge.title);
      assert.deepEqual(titles, ["Stale", "Origin", "Selector conflict"]);
    });
  });

  describe("symlink dot", function () {
    let tmpDir = null;

    afterEach(function () {
      // Retries because Windows keeps a directory non-empty until the last handle on a
      // child closes, and `force` swallows only ENOENT.
      if (tmpDir)
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      tmpDir = null;
    });

    it("shows an 'Installed as symlink' dot for a linked install", function (testContext) {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "card-symlink-"));
      const target = path.join(tmpDir, "x-pkg-src");
      fs.mkdirSync(target);
      const link = path.join(tmpDir, "x-pkg");
      // A junction, so the spec needs no elevated rights on Windows.
      fs.symlinkSync(target, link, "junction");

      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      card = new PackageCard(
        { name: "x-pkg", version: "1.0.0", repository: "owner/x-pkg", path: link },
        new SettingsView(),
        packageManager,
      );

      const badge = card.badgeViews.find((view) => view.badge.title === "Installed as symlink");
      assert.ok(badge);
      assert.equal(card.refs.badges.querySelectorAll(".package-badge-dot").length, 1);
    });

    it("shows no symlink dot for a real install directory", function (testContext) {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "card-symlink-"));
      const dir = path.join(tmpDir, "x-pkg");
      fs.mkdirSync(dir);

      setPackageStatusSpies(testContext, { installed: true, disabled: false, hasSettings: false });
      card = new PackageCard(
        { name: "x-pkg", version: "1.0.0", repository: "owner/x-pkg", path: dir },
        new SettingsView(),
        packageManager,
      );

      assert.equal(
        card.badgeViews.some((view) => view.badge.title === "Installed as symlink"),
        false,
      );
    });
  });
});

function isDisplayed(element) {
  return !!element && (element.offsetWidth !== 0 || element.offsetHeight !== 0);
}
