const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const PackageCard = require("../../lib/packages/package-card");
const { usePackageCards, mockPackageStatus, isDisplayed } = require("./helpers/package-cards");

describe("PackageCard", () => {
  const fixture = usePackageCards();
  describe("version requests", () => {
    const tick = require("../../spec/helpers/test-timers")();
    function catalogPack() {
      return {
        name: "versions",
        repository: "owner/versions",
        originKey: "github.com/owner/versions",
        installSource: "owner/versions",
        status: "ready",
        engines: { lumine: "*" },
        selectedRef: { type: "tag", value: "v1" },
        refs: { tags: [{ name: "v1" }, { name: "v2" }, { name: "v3" }] },
      };
    }

    it("delays the spinner and prevents an old ref index from replacing the selection", async (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const pack = {
        ...catalogPack(),
        refs: undefined,
        apmInstallSource: { type: "git", sha: "a".repeat(40) },
      };
      const card = fixture.create(pack);
      const client = fixture.manager.getCatalogClient();
      const delayed = Promise.withResolvers();
      t.mock.method(client, "loadRefs", () => delayed.promise);
      const selection = { ...catalogPack(), selectedRef: { type: "tag", value: "v2" } };
      t.mock.method(client, "selectRef", async () => selection);
      const list = card.loadVersionRefs();
      assert.equal(card.loadVersionRefs(), list);
      const spinner = card.refs.versionSpinner;
      tick(199);
      assert.ok(spinner.classList.contains("hidden"));
      tick(1);
      assert.ok(!spinner.classList.contains("hidden"));
      await card.selectRef(selection.selectedRef);
      delayed.resolve(catalogPack());
      await list;
      tick(200);
      assert.ok(spinner.classList.contains("hidden"));
      assert.equal(card.pack, selection);
    });

    it("only publishes and caches the most recent version selection", async (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const pack = catalogPack();
      const onPackUpdated = t.mock.fn();
      const card = fixture.create(pack, { onPackUpdated });
      const install = t.mock.method(fixture.manager, "install", () => {});
      const client = fixture.manager.getCatalogClient();
      const older = Promise.withResolvers();
      const newer = Promise.withResolvers();
      t.mock.method(client, "readPackageExpectation", async () => null);
      t.mock.method(client, "readCatalogCache", async () => ({}));
      t.mock.method(client, "hydrate", ({ installSource }) =>
        installSource.endsWith("v2") ? older.promise : newer.promise,
      );
      const cache = t.mock.method(client, "updateCachedPackage", async () => {});
      const second = { ...pack, selectedRef: { type: "tag", value: "v2" } };
      const third = { ...pack, selectedRef: { type: "tag", value: "v3" } };
      const firstRequest = card.selectRef(second.selectedRef);
      const latest = card.selectRef(third.selectedRef);
      card.refs.installButton.click();
      assert.equal(install.mock.callCount(), 0);
      assert.equal(card.pack, pack);
      newer.resolve(third);
      await latest;
      older.resolve(second);
      await firstRequest;
      tick(200);
      assert.equal(card.element.inert, false);
      assert.equal(card.pack, third);
      assert.equal(card.refs.versionValue.value, "tag:v3");
      assert.deepEqual(globalThis.callArgs(onPackUpdated), [[third]]);
      assert.equal(cache.mock.callCount(), 1);
      assert.equal(cache.mock.calls[0].arguments[0], third);
    });

    it("ignores validation failure after a card is retired", async (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const onPackUpdated = t.mock.fn();
      const pack = catalogPack();
      const card = fixture.create(pack, { onPackUpdated });
      const delayed = Promise.withResolvers();
      t.mock.method(fixture.manager.getCatalogClient(), "selectRef", () => delayed.promise);
      const selected = card.selectRef({ type: "tag", value: "v2" });
      await card.destroy();
      tick(200);
      delayed.reject(new Error("offline"));
      await selected;
      assert.equal(card.pack, pack);
      assert.equal(onPackUpdated.mock.callCount(), 0);
    });
  });
  describe("Git ref selection", () => {
    it("lists every cached tag and the default branch as version choices", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const card = fixture.create({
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
      });
      const labels = card.refs.versionValue.items.map(({ label }) => label);
      assert.deepEqual(labels, ["@v2.0.0", "@nightly", "~main"]);
      assert.equal(card.refs.versionValue.value, "tag:v2.0.0");
    });

    it("loads refs before the shared picker opens", async (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const metadata = {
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
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const client = fixture.manager.getCatalogClient();
      const loadRefs = t.mock.method(client, "loadRefs", (pack) =>
        Promise.resolve({
          ...pack,
          refs: { defaultBranch: "main", tags: [{ name: "v1.0.0", sha: "a".repeat(40) }] },
        }),
      );

      const card = fixture.create({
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
      });
      globalThis.attachToDOM(card.element);
      // Installed cards have no ref index until the dropdown is opened.
      assert.equal(card.refs.versionValue.controller.element.getAttribute("role"), "combobox");
      assert.equal(card.pack.refs, undefined);

      await card.refs.versionValue.open();

      assert.notEqual(loadRefs.mock.callCount(), 0);
      const labels = card.refs.versionValue.items.map(({ label }) => label);
      assert.ok(labels.includes("@v1.0.0"));
      assert.ok(labels.includes("~main"));
      // The spinner is hidden again once loading finishes.
      assert.ok(card.refs.versionSpinner.classList.contains("hidden"));
    });

    it("reflects the installed branch, not the catalog tag, in the version selector", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const metadata = {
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
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const card = fixture.create({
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
      });
      globalThis.attachToDOM(card.element);
      assert.equal(card.refs.versionValue.value, "branch:master");
    });

    it("offers an update on the browse card when the installed branch HEAD advanced", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const metadata = {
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
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const card = fixture.create({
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
      });
      globalThis.attachToDOM(card.element);
      assert.equal(card.refs.versionValue.value, "branch:master");
      assert.equal(isDisplayed(card.refs.updateButton), true);
      assert.ok(card.refs.updateButton.textContent.includes("Update to"));
    });

    it("blocks a ref whose manifest renamed an already-installed origin", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      let installed = {
        name: "old-package-name",
        originKey: "github.com/owner/repo",
      };
      t.mock.method(fixture.manager, "findInstalledPackageByOrigin", () => installed);
      t.mock.method(fixture.manager, "install", () => {});
      const card = fixture.create({
        name: "new-package-name",
        repository: "owner/repo",
        originKey: "github.com/owner/repo",
        status: "ready",
        engines: { lumine: "*" },
        resolvedSha: "a".repeat(40),
      });
      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.installButton), true);
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.equal(isDisplayed(card.refs.replaceButton), false);
      assert.ok(card.refs.originRenameWarning.textContent.includes("old-package-name"));
      assert.ok(card.refs.originRenameWarning.textContent.includes("new-package-name"));
      card.refs.installButton.click();
      assert.equal(fixture.manager.install.mock.callCount(), 0);

      installed = null;
      fixture.manager.emitPackageEvent("uninstalled", {
        name: "old-package-name",
        originKey: "github.com/owner/repo",
      });
      assert.ok(!card.refs.installButton.classList.contains("disabled"));
      assert.equal(isDisplayed(card.refs.originRenameWarning), false);
    });
  });

  describe("the Git install version label", () => {
    const sha = "abcdef1234567890";
    for (const [title, source, text, value] of [
      [
        "shows @tag when installed from a tag",
        { selector: { type: "tag", value: "6.0.0" }, version: "6.0.0" },
        "@6.0.0",
        "tag:6.0.0",
      ],
      [
        "shows @tag when installed from the latest tag",
        { selector: { type: "latest", value: "6.0.0" }, version: "6.0.0" },
        "@6.0.0",
      ],
      [
        "shows #<commit>~branch when installed from a branch",
        { selector: { type: "branch", value: "develop" } },
        "#abcdef12~develop",
        "branch:develop",
      ],
      [
        "shows #<commit> when installed from a commit",
        { selector: { type: "commit", value: sha } },
        "#abcdef12",
      ],
      ["shows #<commit> for a legacy install without a selector", {}, "#abcdef12"],
    ]) {
      it(title, (t) => {
        mockPackageStatus(t, { installed: true, disabled: false });
        const card = fixture.create({
          name: "git-package",
          version: "6.0.0",
          repository: "owner/git-package",
          apmInstallSource: { type: "git", sha, ...source },
        });
        globalThis.attachToDOM(card.element);
        const label = card.refs.versionValue;
        if (value !== undefined) assert.equal(label.value, value);
        assert.equal(label.textContent, text);
      });
    }
  });
});
