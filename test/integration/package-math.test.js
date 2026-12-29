const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const PackageDocsView = require("../../lib/packages/package-docs-view");
const PackageReadmeView = require("../../lib/packages/package-readme-view");
const { collectDocuments } = require("../../lib/controls/markdown-headings");

function docs(...files) {
  const root = globalThis.createTempDirectory("package-math-");
  fs.mkdirSync(path.join(root, "docs"));
  for (const [index, source] of files.entries()) {
    fs.writeFileSync(path.join(root, "docs", index + ".md"), source);
  }
  return new PackageDocsView(root);
}

function mount(t, view) {
  t.after(() => view.destroy());
  view.element.style.cssText = "position:fixed;inset:0;overflow:auto";
  globalThis.attachToDOM(view.element);
}

test("ordinary package documents render synchronously without a math renderer", (t) => {
  const create = t.mock.method(lumine.tools.markdown, "createMathRenderer");
  const readme = new PackageReadmeView("# Title", "README.md", true);
  const guide = docs("**Installation**");
  mount(t, readme);
  mount(t, guide);
  assert.equal(readme.packageReadme.querySelector("h1").textContent, "Title");
  assert.equal(guide.packageDocs.querySelector("strong").textContent, "Installation");
  assert.equal(create.mock.callCount(), 0);
});

test("literal dollars and code samples leave no pending documentation work", (t) => {
  const view = new PackageReadmeView("Cost $5 or $10 with `$example$`.", "README.md", true);
  mount(t, view);
  assert.equal(view.packageReadme.querySelector("code").textContent, "$example$");
  assert.equal(view.markdown.observer, undefined);
});

test("catalog math preserves anchors and headings, sanitization and external image blocking", async (t) => {
  const source = [
    "# Area $x$",
    "[Back](#area-x)",
    "`$literal$` costs $5 or $10",
    "![external](./chart.jpg)",
    '<picture><source srcset="https://example.invalid/large.png"><img alt="raw" src="//example.invalid/small.png"></picture>',
    "<script>bad()</script>",
    "~~~math\n\\frac{1}{2}\n~~~",
  ].join("\n\n");
  const view = new PackageReadmeView(source, "https://github.com/example/pkg", false);
  mount(t, view);
  const root = view.packageReadme;
  const heading = root.querySelector("h1");
  const anchor = heading.querySelector("#user-content-area-x");
  const link = root.querySelector("a[href='#area-x']");
  const image = root.querySelector('img[alt="external"]');
  assert.ok(anchor);
  assert.equal(image.dataset.externalSrc, "https://github.com/example/pkg/raw/HEAD/chart.jpg");
  assert.equal(root.querySelector("script,img[src],[srcset]"), null);
  await globalThis.conditionPromise(() => root.querySelector(".lumine-math-display svg path"));
  assert.ok(heading.querySelector(".lumine-math-inline svg path"));
  assert.notEqual(getComputedStyle(heading.querySelector("svg")).display, "block");
  assert.equal(root.querySelectorAll(".lumine-math").length, 2);
  assert.equal(root.querySelector("code").textContent, "$literal$");
  assert.equal(root.querySelector("script,img[src],[srcset],[data-mjx-error]"), null);
  assert.equal(root.querySelector("img"), image);
  assert.equal(root.querySelector("h1"), heading);
  const scroll = t.mock.method(anchor, "scrollIntoView", () => {});
  link.click();
  assert.equal(scroll.mock.callCount(), 1);
  const [chapter] = collectDocuments({ key: "readme", element: view.element }, "pkg");
  assert.equal(chapter.headings[0].label, "Area $x$");
});

test("hidden documentation waits until shown and keeps macros and heading links local to each file", async (t) => {
  const batch = t.mock.method(lumine.tools.math, "renderBatch");
  const view = docs(
    "# Results\n\n$\\newcommand{\\testvar}{x}$ $\\testvar$",
    "# Results\n\n[Back](#results)\n\n$\\newcommand{\\testvar}{y}$ $\\testvar$",
  );
  const [first, second] = view.packageDocs.querySelectorAll(".package-doc");
  second.hidden = true;
  mount(t, view);
  await globalThis.conditionPromise(() => first.querySelector("svg path"));
  assert.equal(batch.mock.callCount(), 1);
  assert.equal(second.querySelector("svg"), null);
  second.hidden = false;
  await globalThis.conditionPromise(() => second.querySelector("svg path"));
  assert.equal(batch.mock.callCount(), 2);
  assert.equal(view.packageDocs.querySelector("[data-mjx-error]"), null);
  assert.notEqual(
    first.querySelector("path").getAttribute("d"),
    second.querySelector("path").getAttribute("d"),
  );
  const scroll = t.mock.method(
    second.querySelector("#user-content-results"),
    "scrollIntoView",
    () => {},
  );
  second.querySelector("a[href='#results']").click();
  assert.equal(scroll.mock.callCount(), 1);
});

test("replacing a README retires unfinished conversion even if the worker replies late", async (t) => {
  const PackageDetailView = require("../../lib/packages/package-detail-view");
  const PackageManager = require("../../lib/catalog/package-manager");
  const SettingsView = require("../../lib/settings-view");
  const pending = Promise.withResolvers();
  const render = t.mock.method(lumine.tools.math, "renderBatch", () => pending.promise);
  const settings = new SettingsView();
  t.after(() => settings.destroy());
  const metadata = {
    name: "math-preview",
    version: "1.0.0",
    engines: { lumine: "^1.0.0" },
    readme: "$x$",
  };
  const detail = new PackageDetailView({ ...metadata, metadata }, settings, new PackageManager());
  mount(t, detail);
  const previous = detail.readmeView.packageReadme;
  await globalThis.conditionPromise(() => render.mock.callCount() > 0);
  const { signal } = render.mock.calls[0].arguments[1];
  assert.equal(signal.aborted, false);
  metadata.readme = "# New version";
  detail.renderReadme();
  assert.equal(signal.aborted, true);
  pending.resolve([{ kind: "math", display: false, svg: "<svg></svg>" }]);
  await globalThis.flushMicrotasks(3);
  assert.equal(previous.querySelector("svg"), null);
  assert.equal(detail.readmeView.packageReadme.querySelector("h1").textContent, "New version");
  assert.equal(detail.readmeView.packageReadme.querySelector("svg"), null);
});

test("destroying documentation cancels its request without publishing into the detached panel", async (t) => {
  const pending = Promise.withResolvers();
  const render = t.mock.method(lumine.tools.math, "renderBatch", () => pending.promise);
  const view = docs("$$x^2$$");
  mount(t, view);
  await globalThis.conditionPromise(() => render.mock.callCount() > 0);
  const { signal } = render.mock.calls[0].arguments[1];
  view.destroy();
  assert.equal(signal.aborted, true);
  pending.resolve([{ kind: "math", display: true, svg: "<svg></svg>" }]);
  await globalThis.flushMicrotasks(3);
  assert.equal(view.packageDocs.querySelector("svg"), null);
});
