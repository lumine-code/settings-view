const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { usePackageCards, mockPackageStatus } = require("./helpers/package-cards");

describe("PackageCard", () => {
  const fixture = usePackageCards();
  it("shows a badge", (t) => {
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
    const card = fixture.create(pack);

    t.mock.method(lumine.shell, "openExternal", () => {});
    globalThis.attachToDOM(card.element);
    const badge = card.element.querySelector(".package-badge-dot");
    assert.ok(badge instanceof HTMLElement);
    assert.ok(badge.classList.contains("badge-dot-warn"));
    badge?.click();
    globalThis.assertCalledWith(lumine.shell.openExternal, "https://example.com");
  });

  describe("status dot", () => {
    it("shows an error dot for a record whose catalog fetch failed", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const card = fixture.create({
        name: "x-pkg",
        originKey: "github.com/lumine-code/x-pkg",
        repository: "lumine-code/x-pkg",
        status: "error",
        error: "boom",
      });
      const dot = card.refs.badges.querySelector(".package-badge-dot");
      assert.notEqual(dot, null);
      assert.equal(dot.classList.contains("badge-dot-error"), true);
    });

    it("shows a warning dot for a stale record", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const card = fixture.create({
        name: "x-pkg",
        originKey: "github.com/lumine-code/x-pkg",
        repository: "lumine-code/x-pkg",
        version: "1.0.0",
        status: "stale",
        error: "boom",
      });
      const dot = card.refs.badges.querySelector(".package-badge-dot");
      assert.notEqual(dot, null);
      assert.equal(dot.classList.contains("badge-dot-stale"), true);
    });

    it("shows no dot for a healthy record", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const card = fixture.create({
        name: "x-pkg",
        repository: "owner/x-pkg",
        version: "1.0.0",
        status: "ready",
      });
      assert.equal(card.refs.badges.querySelector(".package-badge-dot"), null);
    });

    it("shows a warning dot for an install-origin mismatch", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const card = fixture.create({
        name: "x-pkg",
        repository: "owner/x-pkg",
        version: "1.0.0",
        originWarning: "Package repository origin is missing or mismatched.",
      });
      const badge = card.badgeViews.find((view) => view.badge.title === "Origin");
      assert.ok(badge);
      assert.equal(badge.badge.type, "origin");
      assert.ok(badge.badge.text.includes("missing or mismatched"));
    });

    it("shows the selector-conflict dot when catalogs disagree", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const card = fixture.create({
        name: "x-pkg",
        repository: "owner/x-pkg",
        version: "1.0.0",
        status: "ready",
        selectorConflict: true,
      });
      const badge = card.badgeViews.find((view) => view.badge.title === "Selector conflict");
      assert.ok(badge);
      assert.equal(badge.badge.type, "selector");
    });

    it("shows the shadowed dot naming the copy that loads instead", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const card = fixture.create({
        name: "x-pkg",
        repository: "owner/x-pkg",
        version: "1.0.0",
        isShadowed: true,
        shadowedBy: { name: "x-pkg", dirname: "my-checkout", tier: "dev" },
      });
      const badge = card.badgeViews.find((view) => view.badge.title === "Shadowed");
      assert.ok(badge);
      assert.equal(badge.badge.type, "shadowed");
      assert.ok(badge.badge.text.includes("my-checkout"));
    });

    it("shows the source dot on a bundled package running from the source checkout", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const card = fixture.create({
        name: "tabs",
        version: "1.0.0",
        tier: "bundled",
        // What the loader reports while the editor runs from its repository
        // rather than from a build.
        isBundled: false,
        path: path.join("checkout", "packages", "tabs"),
      });
      const badge = card.badgeViews.find((view) => view.badge.title === "From the source checkout");
      assert.ok(badge);
      assert.equal(badge.badge.type, "source");
      assert.ok(badge.badge.text.includes(path.join("packages", "tabs")));
    });

    it("shows no source dot for a bundled package in a build", (t) => {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const card = fixture.create({
        name: "tabs",
        version: "1.0.0",
        tier: "bundled",
        isBundled: true,
      });
      assert.equal(
        card.badgeViews.find((view) => view.badge.title === "From the source checkout"),
        undefined,
      );
    });

    it("shows every applicable dot at once", (t) => {
      mockPackageStatus(t, { installed: false, disabled: false });
      const card = fixture.create({
        name: "x-pkg",
        repository: "owner/x-pkg",
        version: "1.0.0",
        status: "stale",
        error: "boom",
        originWarning: "installed from a different repository",
        selectorConflict: true,
      });
      const titles = card.badgeViews.map((view) => view.badge.title);
      assert.deepEqual(titles, ["Stale", "Origin", "Selector conflict"]);
    });
  });

  describe("symlink dot", () => {
    let tmpDir = null;

    afterEach(function () {
      // Retries because Windows keeps a directory non-empty until the last handle on a
      // child closes, and `force` swallows only ENOENT.
      if (tmpDir)
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      tmpDir = null;
    });

    it("shows an 'Installed as symlink' dot for a linked install", (t) => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "card-symlink-"));
      const target = path.join(tmpDir, "x-pkg-src");
      fs.mkdirSync(target);
      const link = path.join(tmpDir, "x-pkg");
      // A junction, so the spec needs no elevated rights on Windows.
      fs.symlinkSync(target, link, "junction");

      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const card = fixture.create({
        name: "x-pkg",
        version: "1.0.0",
        repository: "owner/x-pkg",
        path: link,
      });

      const badge = card.badgeViews.find((view) => view.badge.title === "Installed as symlink");
      assert.ok(badge);
      assert.equal(card.refs.badges.querySelectorAll(".package-badge-dot").length, 1);
    });

    it("shows no symlink dot for a real install directory", (t) => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "card-symlink-"));
      const dir = path.join(tmpDir, "x-pkg");
      fs.mkdirSync(dir);

      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const card = fixture.create({
        name: "x-pkg",
        version: "1.0.0",
        repository: "owner/x-pkg",
        path: dir,
      });

      assert.equal(
        card.badgeViews.some((view) => view.badge.title === "Installed as symlink"),
        false,
      );
    });
  });
});
