const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("Settings View panel layout and scrolling", () => {
  let view;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    const packageRoot = path.resolve(__dirname, "../..");
    const loaded = lumine.packages.getLoadedPackage("settings-view");
    if (loaded && path.resolve(loaded.path) !== packageRoot)
      await lumine.packages.unloadPackage("settings-view");
    const pack = await lumine.packages.activatePackage(packageRoot);
    assert.equal(path.resolve(pack.path), packageRoot);
    view = await lumine.workspace.open("lumine://config/core");
    await conditionPromise(() => !!view.element.querySelector(".panels > .panels-item"));
  });

  afterEach(async () => {
    if (view && !view.destroyed) await view.destroy();
  });

  it("only reserves a gutter for panels with scope controls", (t) => {
    for (const name of ["Core", "URI Handling", "System"]) {
      const panel = view.getOrCreatePanel(name);
      if (!panel) continue; // System integration depends on the platform.
      view.showPanel(name);
      const body = panel.element.querySelector(".section-body");
      const gutter =
        body.querySelector(".control-group").getBoundingClientRect().left -
        body.getBoundingClientRect().left;
      if (name === "Core") {
        assert.ok(gutter > 0);
      } else {
        assert.equal(gutter, 0, name);
      }
      if (name === "System") {
        const register = t.mock.method(panel, "setRegistration", () => {});
        for (const title of body.querySelectorAll(".setting-title")) title.click();
        assert.equal(register.mock.callCount(), 0);
      }
    }
  });

  it("keeps hover local to the rows and reserves scroll layers for settings forms", () => {
    for (const name of ["Core", "Editor", "Packages"]) {
      view.showPanel(name);
      const panel = view.panelsByName[name].element;
      assert.equal(panel.dataset.scrollHoverScope, "local");
      assert.equal(
        getComputedStyle(panel).willChange.includes("scroll-position"),
        name !== "Packages",
      );
    }
  });

  it("uses transient overlays without a separator or reserved gutter in the center", (t) => {
    assert.equal(view.element.dataset.scrollbarKind, "panel");
    const panels = view.element.querySelector(".panels > .panels-item");
    panels.style.height = "240px";
    panels.style.flex = "none";
    const controller = lumine.scrollbars.attach(panels);
    controller.write(controller.read());
    assert.equal(controller.geometry.layout, "overlay");
    assert.equal(controller.layer.classList.contains("is-document"), false);
    assert.equal(controller.layer.classList.contains("is-persistent"), false);
    assert.equal(getComputedStyle(controller.vertical.element).boxShadow, "none");
    assert.equal(panels.offsetWidth - panels.clientWidth, 0);
    const content = document.createElement("div");
    content.style.height = `${panels.clientHeight + 100}px`;
    const input = document.createElement("input");
    panels.append(content, input);
    try {
      controller.write(controller.read());
      assert.equal(controller.geometry.canScrollVertically, true);
      for (const element of [controller.owner, controller.layer]) {
        const matches = element.matches.bind(element);
        t.mock.method(element, "matches", (selector) =>
          selector === ":hover" ? false : matches(selector),
        );
      }
      controller.activity.clear();
      const before = panels.clientWidth;
      input.focus({ preventScroll: true });
      assert.equal(document.activeElement, input);
      controller.syncVisibility();
      assert.equal(controller.layer.classList.contains("is-revealed"), false);
      assert.equal(panels.clientWidth, before);
      assert.equal(lumine.scrollbars.reveal(panels), true);
      assert.equal(controller.layer.classList.contains("is-revealed"), true);
      assert.equal(panels.clientWidth, before);
      controller.activity.clear();
      assert.equal(document.activeElement, input);
      assert.equal(controller.layer.classList.contains("is-revealed"), false);
    } finally {
      input.remove();
      content.remove();
    }
  });
});
