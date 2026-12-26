const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const BadgeView = require("../../lib/badge-view");

describe("BadgeView", function () {
  it("renders a colored dot classed by the badge type", function () {
    const view = new BadgeView({ title: "Outdated", text: "Update it", type: "warn" });
    assert.ok(view.element.classList.contains("package-badge-dot"));
    assert.ok(view.element.classList.contains("badge-dot-warn"));
  });

  it("falls back to the default dot for an unknown type", function () {
    const view = new BadgeView({ title: "Note" });
    assert.ok(view.element.classList.contains("badge-dot-default"));
    assert.ok(!view.element.classList.contains("has-link"));
  });

  it("combines the title and text for the hover tooltip", function () {
    const view = new BadgeView({ title: "Outdated", text: "GitHub install recommended" });
    assert.equal(view.tooltipText(), "Outdated: GitHub install recommended");
  });

  it("opens the badge link in the browser when clicked", function (t) {
    t.mock.method(lumine.shell, "openExternal", () => {});
    const view = new BadgeView({
      title: "Outdated",
      type: "warn",
      link: "https://example.test/badge",
    });
    assert.ok(view.element.classList.contains("has-link"));
    globalThis.attachToDOM(view.element);
    view.element.click();
    assert.ok(
      lumine.shell.openExternal.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["https://example.test/badge"]),
      ),
    );
  });
});
