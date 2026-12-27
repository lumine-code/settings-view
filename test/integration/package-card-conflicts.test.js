const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const PackageCard = require("../../lib/packages/package-card");
const SettingsView = require("../../lib/settings-view");
const { usePackageCards, mockPackageStatus, isDisplayed } = require("./helpers/package-cards");

describe("PackageCard", () => {
  const fixture = usePackageCards();
  describe("replacing a conflicting package", () => {
    it("offers Replace when a different package holds the name, and swaps on click", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false });
      const metadata = {
        name: "linter",
        version: "1.0.0",
        apmInstallSource: { type: "git", origin: "author-a/linter" },
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const replaceSpy = t.mock.method(fixture.manager, "replace", () => {});

      const card = fixture.create({
        name: "linter",
        repository: "author-b/linter",
        installSource: "author-b/linter",
      });
      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.replaceButton), true);
      assert.equal(isDisplayed(card.refs.installButton), false);

      card.refs.replaceButton.click();

      assert.notEqual(replaceSpy.mock.callCount(), 0);
      assert.equal(replaceSpy.mock.calls.at(-1).arguments[0].name, "linter");
    });

    it("hides Replace for a normal installable package", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const card = fixture.create({
        name: "solo",
        repository: "owner/solo",
        installSource: "owner/solo",
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.replaceButton), false);
    });

    it("never conflicts with itself when the card is built from the installed package", (t) => {
      // A hand-linked checkout can report identities that disagree between
      // sources (e.g. a stale Git remote vs an updated package.json), but a
      // card carrying the install path IS the installed package.
      mockPackageStatus(t, { installed: true, disabled: false });
      const metadata = {
        name: "linter",
        version: "1.0.0",
        repository: "https://github.com/new-owner/linter",
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const card = fixture.create({
        name: "linter",
        version: "1.0.0",
        path: "/home/user/.editor/packages/linter",
        repository: "old-owner/linter",
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.replaceButton), false);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
    });
  });

  describe("when a different package with the same name is being installed", () => {
    let card;
    const emitFor = (event) =>
      fixture.manager.emitter.emit(event, {
        pack: { name: "hydrogen-next", installSource: "lumine-code/hydrogen-next" },
      });

    beforeEach(function (t) {
      mockPackageStatus(t, { installed: false, disabled: false });
      card = fixture.create({
        name: "hydrogen-next",
        version: "4.14.1",
        repository: "asiloisad/community-hydrogen-next",
        engines: { lumine: "*" },
      });
      globalThis.attachToDOM(card.element);
    });

    it("disables this card's install button instead of showing the spinner", () => {
      emitFor("package-installing");
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.ok(!card.refs.installButton.classList.contains("is-installing"));
      assert.equal(card.installBlocked, true);
    });

    it("does not claim a same-named event that carries no origin", () => {
      // The event pack has no recorded origin while this card does; a shared name
      // alone must not make this card show its own install spinner for what is an
      // unrelated (e.g. bundled or hand-placed) package.
      fixture.manager.emitter.emit("package-installing", { pack: { name: "hydrogen-next" } });
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.ok(!card.refs.installButton.classList.contains("is-installing"));
      assert.equal(card.installBlocked, true);
    });

    it("reverts to installable if that install fails", () => {
      emitFor("package-installing");
      assert.ok(card.refs.installButton.classList.contains("disabled"));

      emitFor("package-install-failed");
      assert.ok(!card.refs.installButton.classList.contains("disabled"));
      assert.equal(card.installBlocked, false);
    });

    it("moves to the conflict state if that install succeeds", (t) => {
      emitFor("package-installing");
      PackageCard.prototype.isInstalled.mock.restore();
      t.mock.method(PackageCard.prototype, "isInstalled", () => true);
      const metadata = {
        name: "hydrogen-next",
        apmInstallSource: { type: "git", source: "lumine-code/hydrogen-next" },
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);

      emitFor("package-installed");
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.equal(isDisplayed(card.refs.uninstallButton), false);
      assert.ok(card.installNoteTooltip);
    });
  });

  describe("when an installed package only shares its name with the card's package", () => {
    it("identifies the install by apmInstallSource, not the package.json repository", (t) => {
      // A fork installed from lumine-code/hydrogen-next whose package.json still
      // points repository at the upstream it was forked from. A card for that
      // upstream must still be treated as a *different* package (conflict), and
      // only the card matching the real install source is "installed".
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: true });
      const metadata = {
        name: "hydrogen-next",
        repository: "https://github.com/asiloisad/community-hydrogen-next",
        apmInstallSource: {
          type: "git",
          source: "lumine-code/hydrogen-next",
          repository: "lumine-code/hydrogen-next",
        },
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);

      const upstreamCard = fixture.create({
        name: "hydrogen-next",
        repository: "asiloisad/community-hydrogen-next",
      });
      globalThis.attachToDOM(upstreamCard.element);
      assert.ok(upstreamCard.refs.installButton.classList.contains("disabled"));
      assert.ok(upstreamCard.installNoteTooltip);

      const card = fixture.create({
        name: "hydrogen-next",
        repository: "lumine-code/hydrogen-next",
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.ok(!card.refs.installButton.classList.contains("disabled"));

      upstreamCard.destroy();
    });

    it("offers Replace instead of Install, with an explanatory tooltip", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: true });
      const metadata = {
        name: "shared-name",
        repository: "https://github.com/someone-else/shared-name.git",
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const card = fixture.create({ name: "shared-name", repository: "catalog-owner/shared-name" });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.installButton), false);
      assert.equal(isDisplayed(card.refs.replaceButton), true);
      assert.equal(isDisplayed(card.refs.uninstallButton), false);
      assert.equal(isDisplayed(card.refs.settingsButton), false);
      assert.ok(card.installNoteTooltip);
    });

    it("does not install while in the conflict state", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: true });
      const metadata = {
        name: "shared-name",
        repository: "https://github.com/someone-else/shared-name.git",
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      t.mock.method(fixture.manager, "install", () => {});
      const card = fixture.create({ name: "shared-name", repository: "catalog-owner/shared-name" });
      globalThis.attachToDOM(card.element);
      card.refs.installButton.click();
      assert.equal(fixture.manager.install.mock.callCount(), 0);
    });

    it("re-enables the install button once the origin no longer conflicts", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: true });
      const metadata = {
        name: "shared-name",
        repository: "https://github.com/someone-else/shared-name.git",
      };
      const metadataSpy = t.mock.method(
        PackageCard.prototype,
        "getInstalledMetadata",
        () => metadata,
      );
      const card = fixture.create({ name: "shared-name", repository: "catalog-owner/shared-name" });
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

    it("shows the regular installed state when the origins match", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const metadata = {
        name: "shared-name",
        repository: "https://github.com/catalog-owner/shared-name.git",
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const card = fixture.create({
        name: "shared-name",
        repository: "catalog-owner/shared-name@1.2.0",
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(card.refs.packageMessage.textContent, "");
    });

    it("offers Replace when the name matches a bundled package from another origin", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const metadata = {
        name: "search-panel",
        repository: "https://github.com/lumine-code/lumine.git",
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const card = fixture.create({
        name: "search-panel",
        repository: "impostor-dev/search-panel",
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.installButton), false);
      assert.equal(isDisplayed(card.refs.replaceButton), true);
      assert.equal(card.refs.replaceButton.textContent, "Replace");
      assert.ok(card.installNoteTooltip);
    });

    it("keeps the Uninstall button on a installed package overriding a bundled name", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      t.mock.method(lumine.packages, "isBundledPackage", (name) => name === "fuzzy-explorer");
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => null);
      const card = fixture.create({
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
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.ok(!card.element.classList.contains("is-shadowed"));
    });

    it("keeps the Uninstall button on a linked copy of a bundled name", (t) => {
      // Linked or copied in by hand, so there is no install receipt to go by:
      // what makes this a real install is the directory it was found in.
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      t.mock.method(lumine.packages, "isBundledPackage", (name) => name === "about");
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => null);
      const card = fixture.create({
        name: "about",
        version: "1.0.0",
        path: "/tmp/.lumine/packages/about",
        directoryName: "about",
        tier: "installed",
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(card.isBundledInstance(), false);
    });

    it("keeps the bundled copy of that name un-uninstallable", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      t.mock.method(lumine.packages, "isBundledPackage", (name) => name === "about");
      const card = fixture.create({
        name: "about",
        version: "1.0.0",
        tier: "bundled",
        packageKind: "builtin",
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), false);
      assert.equal(card.isBundledInstance(), true);
    });

    it("renders an overridden bundled package as a greyed-out informational card", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: true });
      t.mock.method(lumine.packages, "isBundledPackage", () => true);
      const card = fixture.create({
        name: "fuzzy-explorer",
        version: "0.3.4",
        repository: "lumine-code/lumine",
        packageKind: "builtin",
        isShadowed: true,
      });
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

    it("blocks Override until the conflicting installed card validates", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const metadata = {
        name: "search-panel",
        repository: "https://github.com/lumine-code/lumine.git",
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const card = fixture.create({
        name: "search-panel",
        repository: "impostor-dev/search-panel",
        originKey: "github.com/impostor-dev/search-panel",
        status: "error",
        error: "Manifest validation failed.",
      });
      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.installButton), true);
      assert.ok(card.refs.installButton.classList.contains("disabled"));
      assert.equal(isDisplayed(card.refs.replaceButton), false);
      assert.ok(card.installNote.includes("Manifest validation failed"));
    });

    it("does not open the installed package's settings from a conflicting card", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: true });
      const metadata = {
        name: "shared-name",
        repository: "https://github.com/someone-else/shared-name.git",
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const settingsView = new SettingsView();
      t.mock.method(settingsView, "showPanel", () => {});
      const card = fixture.create(
        { name: "shared-name", repository: "catalog-owner/shared-name" },
        { settingsView },
      );
      globalThis.attachToDOM(card.element);
      card.element.click();
      assert.equal(settingsView.showPanel.mock.callCount(), 0);
    });

    it("offers an update when the same package is installed with an older version", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const metadata = {
        name: "shared-name",
        version: "1.0.0",
        repository: "https://github.com/user/shared-name.git",
        apmInstallSource: { type: "git", source: "user/shared-name", sha: "abc123def456" },
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const card = fixture.create({
        name: "shared-name",
        version: "1.2.0",
        repository: "user/shared-name",
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.updateButton), true);
      assert.ok(card.refs.updateButton.textContent.includes("Update to 1.2.0"));
      assert.equal(isDisplayed(card.refs.installButton), false);
      assert.equal(card.pack.apmInstallSource.source, "user/shared-name");
    });

    it("shows no update when the installed version matches the catalog version", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const metadata = {
        name: "shared-name",
        version: "1.2.0",
        repository: "https://github.com/user/shared-name.git",
        apmInstallSource: { type: "git", source: "user/shared-name", sha: "abc123def456" },
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const card = fixture.create({
        name: "shared-name",
        version: "1.2.0",
        repository: "user/shared-name",
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.updateButton), false);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
    });

    it("treats an installed package without origin information as the same package", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const metadata = { name: "shared-name" };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
      const card = fixture.create({ name: "shared-name", repository: "catalog-owner/shared-name" });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(card.refs.packageMessage.textContent, "");
    });
  });
});
