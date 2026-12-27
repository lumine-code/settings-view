const { describe, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const PackageDocsView = require("../../lib/packages/package-docs-view");

describe("PackageDocsView", () => {
  let view = null;

  const fixture = (name) => path.join(__dirname, "../../spec/fixtures", name);

  afterEach(() => {
    if (view) {
      view.destroy();
    }
    view = null;
  });

  it("reads the markdown a package ships in docs/", () => {
    view = new PackageDocsView(fixture("package-with-docs"));

    const docs = Array.from(view.packageDocs.querySelectorAll(".package-doc"));
    assert.deepEqual(
      docs.map((element) => element.dataset.docFile),
      ["a.provider.md", "b.provider.md"],
    );
    assert.equal(docs[0].querySelector("h1").textContent, "a.provider");
  });

  it("orders the documents by file name, so a number sets the reading order", () => {
    view = new PackageDocsView(fixture("package-with-ordered-docs"));

    const docs = Array.from(view.packageDocs.querySelectorAll(".package-doc"));
    assert.deepEqual(
      docs.map((element) => element.dataset.docFile),
      ["1_second.md", "2_first.md"],
    );
    // The number never shows: each document is listed by its own headers.
    assert.deepEqual(
      docs.map((element) => element.querySelector("h1").textContent),
      ["second", "first"],
    );
  });

  it("adds safely prefixed heading ids for fragment links", () => {
    view = new PackageDocsView(fixture("package-with-docs"));
    assert.notEqual(view.packageDocs.querySelector("#user-content-contract"), null);
  });

  it("renders nothing for a package with no docs/ directory", () => {
    view = new PackageDocsView(fixture("package-with-readme"));
    assert.equal(view.packageDocs.querySelector(".package-doc"), null);
  });

  it("renders nothing for a package with no path", () => {
    view = new PackageDocsView(undefined);
    assert.equal(view.packageDocs.querySelector(".package-doc"), null);
  });

  it("scrolls within the document that was clicked rather than its namesake", (t) => {
    view = new PackageDocsView(fixture("package-with-docs"));

    const [first, second] = view.packageDocs.querySelectorAll(".package-doc");
    const link = second.querySelector('a[href="#contract"]');
    const target = second.querySelector("#user-content-contract");
    const namesake = first.querySelector("#user-content-contract");
    t.mock.method(target, "scrollIntoView", () => {});
    t.mock.method(namesake, "scrollIntoView", () => {});

    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    assert.ok(target.scrollIntoView.mock.callCount() > 0);
    assert.equal(namesake.scrollIntoView.mock.callCount(), 0);
  });
});
