const { describe, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const PackageReadmeView = require("../../lib/packages/package-readme-view");

describe("PackageReadmeView", () => {
  let view = null;

  const readme = [
    "# Title",
    "",
    "## Table of contents",
    "",
    "- [Title](#title)",
    "- [Install](#install)",
    "- [User content foo](#user-content-foo)",
    "",
    "## Install",
    "",
    "Install instructions.",
    "",
    "## Foo",
    "",
    "## User content foo",
  ].join("\n");

  afterEach(() => {
    if (view) {
      view.destroy();
    }
    view = null;
  });

  describe("rendering a README with a table of contents", () => {
    it("adds safely prefixed heading ids for fragment links", () => {
      view = new PackageReadmeView(readme, "https://github.com/lumine-code/lumine", false);
      assert.notEqual(view.packageReadme.querySelector("#user-content-title"), null);
      assert.notEqual(view.packageReadme.querySelector("#user-content-install"), null);
    });

    it("does not inject heading link icons", () => {
      view = new PackageReadmeView(readme, "https://github.com/lumine-code/lumine", false);
      assert.equal(view.packageReadme.querySelector("svg.octicon"), null);
    });

    it("preserves in-page fragment links for a remote README", () => {
      view = new PackageReadmeView(readme, "https://github.com/lumine-code/lumine", false);
      assert.notEqual(view.packageReadme.querySelector('a[href="#install"]'), null);
    });

    it("scrolls to the matching heading when a fragment link is clicked", (t) => {
      view = new PackageReadmeView(readme, "https://github.com/lumine-code/lumine", false);
      globalThis.attachToDOM(view.element);

      const link = view.packageReadme.querySelector('a[href="#title"]');
      const target = view.packageReadme.querySelector("#user-content-title");
      t.mock.method(target, "scrollIntoView", () => {});

      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

      assert.ok(target.scrollIntoView.mock.callCount() > 0);
    });

    it("prefers the generated prefixed id over a colliding raw id", (t) => {
      view = new PackageReadmeView(readme, "https://github.com/lumine-code/lumine", false);
      const link = view.packageReadme.querySelector('a[href="#user-content-foo"]');
      const rawTarget = view.packageReadme.querySelector("#user-content-foo");
      const prefixedTarget = view.packageReadme.querySelector("#user-content-user-content-foo");
      t.mock.method(rawTarget, "scrollIntoView", () => {});
      t.mock.method(prefixedTarget, "scrollIntoView", () => {});

      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

      assert.ok(prefixedTarget.scrollIntoView.mock.callCount() > 0);
      assert.equal(rawTarget.scrollIntoView.mock.callCount(), 0);
    });
  });
});
