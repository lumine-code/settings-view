const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const path = require("node:path");
const PackageCard = require("../../lib/packages/package-card");
const SettingsView = require("../../lib/settings-view");
const { usePackageCards, mockPackageStatus, isDisplayed } = require("./helpers/package-cards");

describe("PackageCard", () => {
  const fixture = usePackageCards();

  for (const disabled of [false, true]) {
    const state = disabled ? " when the package is disabled" : "";
    it("displays the new version in the update button" + state, (t) => {
      mockPackageStatus(t, { installed: true, disabled, hasSettings: true });
      const card = fixture.create({
        name: "search-panel",
        version: "1.0.0",
        latestVersion: "1.2.0",
      });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.updateButton), true);
      assert.ok(card.refs.updateButton.textContent.includes("Update to 1.2.0"));
    });
  }
  it("offers Update and previews the selected version's description on an installed card", async (t) => {
    mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
    const inspectPackageUpdateResult = Promise.resolve({
      name: "git-package",
      version: "2.0.0",
      description: "Two point oh",
    });
    t.mock.method(fixture.manager, "inspectPackageUpdate", () => inspectPackageUpdateResult);
    const card = fixture.create({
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
    });
    globalThis.attachToDOM(card.element);
    assert.equal(card.refs.packageDescription.textContent, "One point oh");

    card.applyInstalledVersionSelection({ type: "tag", value: "v2.0.0" });

    // Synchronously flips to an update targeting the selected commit.
    assert.equal(isDisplayed(card.refs.updateButton), true);
    assert.ok(card.refs.updateButton.textContent.includes("Update to 2.0.0"));
    assert.equal(card.pack.latestSha, "b".repeat(40));
    const previewArgs = fixture.manager.inspectPackageUpdate.mock.calls.at(-1).arguments;
    assert.equal(previewArgs[1], "b".repeat(40));
    assert.deepEqual(previewArgs[2], { type: "tag", value: "v2.0.0" });

    // The description is previewed from the selected version's manifest.
    await conditionPromise(() => card.refs.packageDescription.textContent === "Two point oh");

    // Selecting the installed version again clears the update and restores it.
    card.applyInstalledVersionSelection({ type: "tag", value: "v1.0.0" });
    assert.equal(isDisplayed(card.refs.updateButton), false);
    assert.equal(card.refs.packageDescription.textContent, "One point oh");
  });

  describe("when the package is installed", () => {
    beforeEach(async () => {
      lumine.packages.loadPackage(
        path.join(__dirname, "../../spec/fixtures", "package-with-config"),
      );
      await conditionPromise(() => lumine.packages.isPackageLoaded("package-with-config") === true);
    });

    it("can be disabled if installed", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false });
      const disablePackageResult = Promise.resolve();
      t.mock.method(lumine.packages, "disablePackage", () => disablePackageResult);

      const card = fixture.create({ name: "test-package" });
      assert.equal(
        card.refs.enablementButton.querySelector(".disable-text").textContent,
        "Disable",
      );
      card.refs.enablementButton.click();
      assert.notEqual(lumine.packages.disablePackage.mock.callCount(), 0);
    });

    it("reports a package enablement failure", async (t) => {
      const error = new Error("deactivation failed");
      mockPackageStatus(t, { installed: true, disabled: false });
      const disablePackageResult2 = Promise.reject(error);
      t.mock.method(lumine.packages, "disablePackage", () => disablePackageResult2);
      t.mock.method(lumine.notifications, "addError", () => {});

      const card = fixture.create({ name: "test-package" });
      card.refs.enablementButton.click();
      await Promise.resolve();

      globalThis.assertCalledWith(lumine.notifications.addError, "Unable to change test-package", {
        detail: error.message,
        dismissable: true,
      });
    });

    it("can be updated", async (t) => {
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      pack.latestVersion = "1.1.0";
      pack.latestSha = "abcdef1234567890";
      pack.apmInstallSource = {
        type: "git",
        source: "example/package-with-config",
        sha: pack.latestSha,
      };
      let packageUpdated = false;

      fixture.manager.on("package-updated", () => (packageUpdated = true));
      // installGitHubPackage resolves with the installed package's metadata,
      // which carries the apmInstallSource (and thus the origin) — mirror that so
      // the "updated" event is recognized as this card's own package.
      const installGitHubPackageResult = Promise.resolve({
        name: "package-with-config",
        apmInstallSource: { type: "git", source: "example/package-with-config" },
      });
      t.mock.method(fixture.manager, "installGitHubPackage", () => installGitHubPackageResult);

      const originalLoadPackage = lumine.packages.loadPackage;
      t.mock.method(lumine.packages, "loadPackage", () =>
        originalLoadPackage.call(
          lumine.packages,
          path.join(__dirname, "../../spec/fixtures", "package-with-config"),
        ),
      );

      const card = fixture.create(pack);
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.updateButton), true);

      card.update().catch(() => {});

      await conditionPromise(() => packageUpdated);

      assert.equal(isDisplayed(card.refs.updateButton), false);
    });

    for (const clickButton of [false, true]) {
      it(`handles an update failure ${clickButton ? "from the update button" : "for an awaiting caller"}`, async (t) => {
        const pack = lumine.packages.getLoadedPackage("package-with-config");
        pack.latestVersion = "1.1.0";
        pack.latestSha = "abcdef1234567890";
        pack.apmInstallSource = {
          type: "git",
          source: "example/package-with-config",
          sha: pack.latestSha,
        };
        let updateFailed = false;

        fixture.manager.on("package-update-failed", () => (updateFailed = true));
        const error = new Error("boom");
        t.mock.method(fixture.manager, "installGitHubPackage", () => Promise.reject(error));
        const checkNativeBuildToolsResult = Promise.resolve();
        t.mock.method(fixture.manager, "checkNativeBuildTools", () => checkNativeBuildToolsResult);
        t.mock.method(lumine.notifications, "addError", () => {});
        t.mock.method(lumine.notifications, "addSuccess", () => {});
        t.mock.method(console, "error", () => {});

        const originalLoadPackage = lumine.packages.loadPackage;
        t.mock.method(lumine.packages, "loadPackage", () =>
          originalLoadPackage.call(
            lumine.packages,
            path.join(__dirname, "../../spec/fixtures", "package-with-config"),
          ),
        );

        const settingsView = new SettingsView({ packageManager: fixture.manager });
        const card = fixture.create(pack, { settingsView });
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
          assert.deepEqual(globalThis.callArgs(lumine.notifications.addError), [
            [
              "Package update failed",
              {
                dismissable: true,
                detail: error.message,
                stack: error.stack,
              },
            ],
          ]);
          assert.equal(lumine.notifications.addSuccess.mock.callCount(), 0);
        } finally {
          window.removeEventListener("unhandledrejection", onUnhandledRejection);
          settingsView.destroy();
        }
      });
    }

    it("does not error when attempting to update without any update available", async (t) => {
      // While this cannot be done through the package card UI,
      // updates can still be triggered through the Updates panel's Update All button
      // https://github.com/atom/settings-view/issues/879

      const pack = lumine.packages.getLoadedPackage("package-with-config");

      const originalLoadPackage = lumine.packages.loadPackage;
      t.mock.method(lumine.packages, "loadPackage", () =>
        originalLoadPackage.call(
          lumine.packages,
          path.join(__dirname, "../../spec/fixtures", "package-with-config"),
        ),
      );

      const card = fixture.create(pack);
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs.updateButton), false);

      await card.update();

      assert.equal(isDisplayed(card.refs.updateButton), false);
    });

    it("will stay disabled after an update", async (t) => {
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      pack.latestVersion = "1.1.0";
      pack.latestSha = "abcdef1234567890";
      pack.apmInstallSource = {
        type: "git",
        source: "example/package-with-config",
        sha: pack.latestSha,
      };
      let packageUpdated = false;

      fixture.manager.on("package-updated", () => (packageUpdated = true));
      // See "can be updated": the resolved pack keeps its apmInstallSource/origin.
      const installGitHubPackageResult2 = Promise.resolve({
        name: "package-with-config",
        apmInstallSource: { type: "git", source: "example/package-with-config" },
      });
      t.mock.method(fixture.manager, "installGitHubPackage", () => installGitHubPackageResult2);

      const originalLoadPackage = lumine.packages.loadPackage;
      t.mock.method(lumine.packages, "loadPackage", () =>
        originalLoadPackage.call(
          lumine.packages,
          path.join(__dirname, "../../spec/fixtures", "package-with-config"),
        ),
      );

      pack.disable();
      const card = fixture.create(pack);
      assert.equal(lumine.packages.isPackageDisabled("package-with-config"), true);
      card.update();

      await conditionPromise(() => packageUpdated);

      assert.equal(lumine.packages.isPackageDisabled("package-with-config"), true);
    });

    it("is uninstalled when the uninstallButton is clicked", async (t) => {
      mockPackageStatus(t, { installed: true, disabled: false });

      let uninstallCallback;
      t.mock.method(fixture.manager, "install");
      t.mock.method(fixture.manager, "uninstall", function (pack, callback) {
        fixture.manager.emitPackageEvent("uninstalling", pack);
        uninstallCallback = function () {
          if (typeof callback === "function") {
            callback();
          }
          fixture.manager.emitPackageEvent("uninstalled", pack);
        };
      });

      const pack = lumine.packages.getLoadedPackage("package-with-config");
      const card = fixture.create(pack);
      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(isDisplayed(card.refs.enablementButton), true);
      card.refs.uninstallButton.click();

      assert.equal(card.refs.uninstallButton.disabled, true);
      assert.equal(card.refs.enablementButton.disabled, true);
      assert.ok(card.refs.uninstallButton.classList.contains("is-uninstalling"));

      assert.notEqual(fixture.manager.uninstall.mock.callCount(), 0);
      assert.deepEqual(
        fixture.manager.uninstall.mock.calls.at(-1).arguments[0].name,
        "package-with-config",
      );

      PackageCard.prototype.isInstalled.mock.restore();
      t.mock.method(PackageCard.prototype, "isInstalled", () => false);
      uninstallCallback(0, "", "");

      await timeoutPromise(1);
      assert.equal(card.refs.uninstallButton.disabled, false);
      assert.ok(!card.refs.uninstallButton.classList.contains("is-uninstalling"));
      assert.equal(isDisplayed(card.refs.installButtonGroup), true);
      assert.equal(isDisplayed(card.refs.updateButtonGroup), false);
      assert.equal(isDisplayed(card.refs.packageActionButtonGroup), false);
    });

    it("shows the settings, uninstall, and enable buttons when disabled", (t) => {
      lumine.config.set("package-with-config.setting", "something");
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      t.mock.method(lumine.packages, "isPackageDisabled", () => true);
      const card = fixture.create(pack);
      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.updateButtonGroup), false);
      assert.equal(isDisplayed(card.refs.installButtonGroup), false);

      assert.equal(isDisplayed(card.refs.settingsButton), true);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(isDisplayed(card.refs.enablementButton), true);
      assert.equal(card.refs.enablementButton.textContent, "Enable");
    });

    it("shows the settings, uninstall, and disable buttons", () => {
      lumine.config.set("package-with-config.setting", "something");
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      const card = fixture.create(pack);

      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.updateButtonGroup), false);
      assert.equal(isDisplayed(card.refs.installButtonGroup), false);

      assert.equal(isDisplayed(card.refs.settingsButton), true);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(isDisplayed(card.refs.enablementButton), true);
      assert.equal(card.refs.enablementButton.textContent, "Disable");
    });

    it("does not show the settings button when there are no settings", (t) => {
      const pack = lumine.packages.getLoadedPackage("package-with-config");
      t.mock.method(PackageCard.prototype, "hasSettings", () => false);
      const card = fixture.create(pack);

      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.settingsButton), false);
      assert.equal(isDisplayed(card.refs.uninstallButton), true);
      assert.equal(isDisplayed(card.refs.enablementButton), true);
      assert.equal(card.refs.enablementButton.textContent, "Disable");
    });
  });
});
