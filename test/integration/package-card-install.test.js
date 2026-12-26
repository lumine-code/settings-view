const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { usePackageCards, mockPackageStatus, isDisplayed } = require("./helpers/package-cards");

describe("PackageCard", () => {
  const fixture = usePackageCards();
  describe("when the package is not installed", () => {
    it("shows the settings, uninstall, and disable buttons", () => {
      const pack = {
        name: "some-package",
        version: "0.1.0",
        repository: "http://github.com/omgwow/some-package",
      };
      const card = fixture.create(pack);

      globalThis.attachToDOM(card.element);

      assert.equal(isDisplayed(card.refs.installButtonGroup), true);
      assert.equal(isDisplayed(card.refs.updateButtonGroup), false);
      assert.equal(isDisplayed(card.refs.packageActionButtonGroup), false);
    });

    it("can be installed if currently not installed", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      t.mock.method(fixture.manager, "install", () => {});

      const card = fixture.create({ name: "test-package", engines: { lumine: "*" } });
      assert.notEqual(card.refs.installButton.style.display, "none");
      assert.equal(card.refs.uninstallButton.style.display, "none");
      card.refs.installButton.click();
      assert.notEqual(fixture.manager.install.mock.callCount(), 0);
    });

    it("can be installed if currently not installed and package latest release engine match lumine version", (t) => {
      t.mock.method(fixture.manager, "install", () => {});
      t.mock.method(
        fixture.manager,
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

      mockPackageStatus(t, { installed: false, disabled: false });

      const card = fixture.create({
        name: "test-package",
        version: "0.1.0",
        engines: {
          lumine: ">0.50.0",
        },
      });

      // In that case there's no need to make a request to get all the versions
      assert.equal(fixture.manager.loadCompatiblePackageVersion.mock.callCount(), 0);

      assert.notEqual(card.refs.installButton.style.display, "none");
      assert.equal(card.refs.uninstallButton.style.display, "none");
      card.refs.installButton.click();
      assert.notEqual(fixture.manager.install.mock.callCount(), 0);
      assert.deepEqual(fixture.manager.install.mock.calls.at(-1).arguments[0], {
        name: "test-package",
        version: "0.1.0",
        engines: {
          lumine: ">0.50.0",
        },
      });
    });

    it("can be installed with a previous version whose engine match the current lumine version", (t) => {
      t.mock.method(fixture.manager, "install", () => {});
      t.mock.method(
        fixture.manager,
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

      mockPackageStatus(t, { installed: false, disabled: false });

      const card = fixture.create({
        name: "test-package",
        version: "0.1.0",
        engines: {
          lumine: ">99.0.0",
        },
      });

      assert.notEqual(card.refs.installButton.style.display, "none");
      assert.ok(!card.refs.installButton.classList.contains("disabled"));
      assert.equal(card.refs.uninstallButton.style.display, "none");
      assert.equal(card.refs.versionValue.textContent, "0.0.1");
      assert.ok(card.refs.versionValue.classList.contains("text-warning"));
      // The compatibility note is shown as a hover tooltip, not inline text.
      assert.equal(card.installBlocked, false);
      assert.ok(card.installNoteTooltip);
      card.refs.installButton.click();
      assert.notEqual(fixture.manager.install.mock.callCount(), 0);
      assert.deepEqual(fixture.manager.install.mock.calls.at(-1).arguments[0], {
        name: "test-package",
        version: "0.0.1",
        engines: {
          lumine: ">0.50.0",
        },
      });
    });

    it("can't be installed if there is no version compatible with the current lumine version", (t) => {
      t.mock.method(
        fixture.manager,
        "loadCompatiblePackageVersion",
        function (packageName, callback) {
          const pack = { name: packageName };

          return callback(null, pack);
        },
      );

      mockPackageStatus(t, { installed: false, disabled: false });

      const pack = {
        name: "test-package",
        engines: {
          lumine: ">=99.0.0",
        },
      };
      const card = fixture.create(pack);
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
});
