const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { usePackageCards, mockPackageStatus, isDisplayed } = require("./helpers/package-cards");

describe("PackageCard", () => {
  const fixture = usePackageCards();

  for (const [control, ref] of [
    ["disable control", "enablementButton"],
    ["status indicator", "statusIndicatorButton"],
    ["settings button", "settingsButton"],
  ]) {
    it("doesn't show the " + control + " for a theme", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false });
      const card = fixture.create({ theme: "syntax", name: "test-theme" });
      globalThis.attachToDOM(card.element);
      assert.equal(isDisplayed(card.refs[ref]), false);
    });
  }
  it("doesn't show the settings button on the settings view", (t) => {
    mockPackageStatus(t, { installed: true, disabled: false, hasSettings: true });
    const card = fixture.create(
      { name: "test-package" },
      {
        onSettingsView: true,
      },
    );
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.settingsButton), false);
  });

  it("removes the settings button if a package has no settings", (t) => {
    mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
    const card = fixture.create({ name: "test-package" });
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.settingsButton), false);
  });

  it("removes the uninstall button if a package has is a bundled package", (t) => {
    mockPackageStatus(t, { installed: true, disabled: false, hasSettings: true });
    const card = fixture.create({ name: "search-panel" });
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.uninstallButton), false);
  });

  describe("display name for Git packages", () => {
    const gitUrlInfo = { project: "community-invert-colors", type: "github" };

    it("labels a pre-install Git card with the repository project name", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const card = fixture.create({
        name: "asiloisad/community-invert-colors@0.4.0",
        repository: "asiloisad/community-invert-colors",
        gitUrlInfo,
      });
      assert.equal(card.refs.packageName.textContent, "community-invert-colors");
    });

    it("labels an installed package with its real package.json name", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false });
      const card = fixture.create({
        name: "invert-colors",
        repository: "asiloisad/community-invert-colors",
        gitUrlInfo,
        apmInstallSource: { type: "git", source: "asiloisad/community-invert-colors" },
      });
      assert.equal(card.refs.packageName.textContent, "invert-colors");
    });
  });

  for (const closeBeforeResponse of [false, true]) {
    it(`${closeBeforeResponse ? "ignores a delayed avatar after destroying" : "loads a delayed avatar into"} its package card`, async (t) => {
      mockPackageStatus(t, { installed: false, disabled: false, hasSettings: false });
      let completeResponse, delivered;
      const response = new Promise((resolve) => (completeResponse = resolve));
      const avatarCache = {
        avatar: t.mock.fn((_owner, callback) => {
          delivered = response.then((avatarPath) => callback(null, avatarPath));
        }),
      };
      t.mock.method(fixture.manager, "getAvatarCache", () => avatarCache);
      const card = fixture.create({
        name: "sample-package",
        repository: "owner/sample-package",
        originKey: "github.com/owner/sample-package",
        status: "ready",
      });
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
          closeBeforeResponse ? initialSource : lumine.application.getMediaURL(avatarPath),
        );
        if (!closeBeforeResponse) {
          await avatar.decode();
          assert.ok(avatar.naturalWidth > 0);
        }
      } finally {
        if (!card.destroyed) await card.destroy();
        completeResponse(avatarPath);
      }
    });
  }

  it("loads the author avatar for a hydrated installed card", (t) => {
    mockPackageStatus(t, { installed: false, disabled: false });
    const avatarCache = { avatar: t.mock.fn() };
    t.mock.method(fixture.manager, "getAvatarCache", () => avatarCache);

    fixture.create({
      name: "sample-package",
      repository: "owner/sample-package",
      originKey: "github.com/owner/sample-package",
      status: "ready",
    });

    // The avatar comes from the author's GitHub avatar URL by owner login, not
    // the package registry, so catalog cards show it too.
    assert.notEqual(avatarCache.avatar.mock.callCount(), 0);
    assert.equal(avatarCache.avatar.mock.calls.at(-1).arguments[0], "owner");
  });

  describe("the directory a package lives in", () => {
    it("is named beside the repository when it is not the package's own name", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false });
      const card = fixture.create({
        name: "invert-colors",
        directoryName: "community-invert-colors",
      });
      assert.equal(card.refs.packageDirectory.textContent, "community-invert-colors");
      assert.equal(card.refs.packageDirectory.style.display, "");
      // It says where this copy is, not where to go: the repository is the link.
      assert.equal(card.refs.packageDirectory.tagName, "SPAN");
      assert.equal(card.refs.packageMessage.textContent, "");
    });

    it("is named on a shadowed copy too", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const card = fixture.create({
        name: "invert-colors",
        directoryName: "zz-old-copy",
        isShadowed: true,
        shadowedBy: { name: "invert-colors", dirname: "invert-colors", tier: "installed" },
      });
      assert.equal(card.refs.packageDirectory.textContent, "zz-old-copy");
      // Which copy loads is the dot's to say, and it says it once.
      assert.equal(card.refs.packageMessage.textContent, "");
      const badge = card.badgeViews.find((view) => view.badge.title === "Shadowed");
      assert.ok(badge.badge.text.includes("invert-colors"));
    });

    it("says nothing when the directory matches the package name", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false });
      const card = fixture.create({ name: "invert-colors", directoryName: "invert-colors" });
      assert.equal(card.refs.packageDirectory.textContent, "");
      assert.equal(card.refs.packageDirectory.style.display, "none");
    });

    it("says nothing for a card without directory information", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const card = fixture.create({ name: "some-package", repository: "owner/some-package" });
      assert.equal(card.refs.packageDirectory.textContent, "");
    });
  });
});
