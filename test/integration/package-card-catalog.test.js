const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const PackageCard = require("../../lib/packages/package-card");
const { usePackageCards, mockPackageStatus, isDisplayed } = require("./helpers/package-cards");

describe("PackageCard", () => {
  const fixture = usePackageCards();
  it("shows the owner/repo reference so same-named packages are distinguishable", (t) => {
    mockPackageStatus(t, { installed: false, disabled: false });
    const card = fixture.create({
      name: "twin",
      repository: "https://github.com/author-two/twin.git",
    });
    globalThis.attachToDOM(card.element);
    assert.equal(card.refs.repoLink.textContent, "author-two/twin");
  });

  it("shows complete catalog provenance and selector conflicts", (t) => {
    mockPackageStatus(t, { installed: false, disabled: false });
    const card = fixture.create({
      name: "twin",
      repository: "author/twin",
      originKey: "github.com/author/twin",
      status: "ready",
      catalogSelectors: [
        { catalogSource: "first/catalog", selector: { type: "latest", value: null } },
        { catalogSource: "second/catalog", selector: { type: "branch", value: "Next" } },
      ],
      selectorConflict: true,
    });

    // Catalog provenance now lives in the repository hover tooltip.
    const tooltip = card.catalogTooltipLines().join(" ");
    assert.ok(tooltip.includes("first/catalog"));
    assert.ok(tooltip.includes("second/catalog (branch:Next)"));
    assert.ok(tooltip.includes("first catalog wins"));
  });

  it("lists every source with bold labels in the repo tooltip", (t) => {
    mockPackageStatus(t, { installed: false, disabled: false });
    const card = fixture.create({
      name: "twin",
      repository: "author/twin",
      originKey: "github.com/author/twin",
      status: "ready",
      catalogSelectors: [
        { catalogSource: "owner/catalog", selector: { type: "latest", value: null } },
        { catalogSource: "other/catalog", selector: { type: "latest", value: null } },
      ],
    });

    const tooltip = card.catalogTooltipLines().join(" ");
    assert.ok(tooltip.includes("<strong>Origin:</strong>"));
    assert.ok(tooltip.includes("<strong>Catalogs:</strong>"));
    assert.ok(tooltip.includes("owner/catalog"));
    assert.ok(tooltip.includes("other/catalog"));
  });

  it("disables install with a hover note when no compatible version exists", (t) => {
    mockPackageStatus(t, { installed: false, disabled: false });
    t.mock.method(fixture.manager, "loadCompatiblePackageVersion", (name, cb) => cb(null, {}));
    const card = fixture.create({
      name: "test-engines-package",
      repository: "owner/test-engines-package",
      engines: { lumine: ">=100.0.0" },
    });
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.installButton), true);
    assert.ok(card.refs.installButton.classList.contains("disabled"));
    assert.equal(card.installBlocked, true);
    assert.ok(card.installNoteTooltip);
    assert.equal(card.refs.packageMessage.textContent, "");
  });

  it("greys Install for an incompatible catalog card but keeps the version switchable", (t) => {
    mockPackageStatus(t, { installed: false, disabled: false });
    t.mock.method(fixture.manager, "loadCompatiblePackageVersion", () => {});
    const card = fixture.create({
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
    });
    globalThis.attachToDOM(card.element);
    assert.equal(isDisplayed(card.refs.installButton), true);
    assert.ok(card.refs.installButton.classList.contains("disabled"));
    assert.equal(card.installBlocked, true);
    // The version selector still works, and the legacy registry is not queried.
    assert.equal(card.refs.versionValue.controller.element.getAttribute("role"), "combobox");
    assert.equal(fixture.manager.loadCompatiblePackageVersion.mock.callCount(), 0);
  });

  describe("when a catalog record failed hydration for an installed package", () => {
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

    beforeEach(function (t) {
      mockPackageStatus(t, { installed: true, disabled: false, hasSettings: false });
      const metadata = {
        name: "x-pkg",
        version: "1.2.3",
        description: "Colors the cursor.",
        license: "MIT",
        repository: "https://github.com/lumine-code/x-pkg",
      };
      t.mock.method(PackageCard.prototype, "getInstalledMetadata", () => metadata);
    });

    it("fills the card from the installed package's metadata", () => {
      const card = fixture.create(brokenRecord());
      globalThis.attachToDOM(card.element);

      assert.equal(card.refs.packageDescription.textContent, "Colors the cursor.");
      assert.equal(card.refs.versionValue.textContent, "1.2.3");
      assert.equal(card.element.querySelector(".package-license").textContent, "MIT");
    });

    it("does not adopt local metadata for a same-named package from another origin", () => {
      const mockResult2 = {
        name: "x-pkg",
        version: "9.9.9",
        description: "An unrelated package.",
        apmInstallSource: { type: "git", origin: "github.com/someone-else/x-pkg" },
      };
      PackageCard.prototype.getInstalledMetadata.mock.mockImplementation(() => mockResult2);
      const card = fixture.create(brokenRecord());
      globalThis.attachToDOM(card.element);

      assert.equal(card.refs.packageDescription.textContent, "");
      assert.equal(card.refs.versionValue.textContent, "");
    });
  });
});
