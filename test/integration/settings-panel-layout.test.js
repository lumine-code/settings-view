const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

describe("SettingsPanel scope marker layout", () => {
  let settingsPanel;
  let scopeContext;
  let wrapper;

  beforeEach(async () => {
    const pack = await lumine.packages.activatePackage("settings-view");
    // Settings View can be generation-swapped between spec groups. Reacquire
    // its constructor and shared context from the currently active package.
    const SettingsPanel = require(path.join(pack.path, "lib", "settings/settings-panel"));
    scopeContext = require(path.join(pack.path, "lib", "settings/scope-context"));
    scopeContext.set(null);
    scopeContext.setTarget("global");
    scopeContext.setModifiedOnly(false);
    lumine.config.setSchema("settings-layout", {
      type: "object",
      properties: {
        title: { type: "string", default: "A setting" },
        nested: {
          type: "object",
          properties: { title: { type: "string", default: "A nested setting" } },
        },
      },
    });
    settingsPanel = new SettingsPanel({ namespace: "settings-layout", includeTitle: false });
    wrapper = document.createElement("div");
    wrapper.className = "settings-view";
    wrapper.style.width = "420px";
    const panels = document.createElement("div");
    panels.className = "panels";
    const item = document.createElement("div");
    item.className = "panels-item";
    item.appendChild(settingsPanel.element);
    panels.appendChild(item);
    wrapper.appendChild(panels);
    globalThis.attachToDOM(wrapper);
  });

  afterEach(async () => {
    settingsPanel?.destroy();
    settingsPanel = null;
    scopeContext?.set(null);
    scopeContext?.setTarget("global");
    scopeContext?.setModifiedOnly(false);
    wrapper?.remove();
    await lumine.packages.deactivatePackage("settings-view");
  });

  it("keeps the same gap on both sides of the scope field", () => {
    wrapper.style.width = "960px";
    const bounds = (selector) => wrapper.querySelector(selector).getBoundingClientRect();
    for (const gap of [8, 12]) {
      wrapper.style.setProperty("--ui-spacing", `${gap}px`);
      const field = bounds(".settings-scope-editor");
      assert.equal(field.left - bounds(".settings-target-checkbox").right, gap);
      assert.equal(bounds(".settings-modified-filters").left - field.right, gap);
    }
  });

  it("filters nested groups live and reports an empty scope", () => {
    const find = (key) =>
      wrapper.querySelector('.control-group[data-setting-key="settings-layout.' + key + '"]');
    const filter = wrapper.querySelector(".settings-modified-filter");
    const all = wrapper.querySelector(".settings-all-filter");
    assert.equal(all.parentElement, filter.parentElement);
    assert.ok(all.parentElement.classList.contains("btn-group"));
    assert.ok(all.classList.contains("selected"));
    assert.equal(filter.getAttribute("aria-pressed"), "false");
    const empty = wrapper.querySelector(".settings-modified-empty");
    const visible = (el) => getComputedStyle(el).display !== "none";
    const toggle = find("nested.title").querySelector(".scope-override-toggle");
    toggle.click();
    filter.click();
    filter.click();
    assert.ok(filter.classList.contains("selected"));
    assert.equal(all.getAttribute("aria-pressed"), "false");
    assert.equal(visible(find("title")), false);
    assert.equal(visible(find("nested")), true);
    assert.equal(visible(empty), false);
    scopeContext.setTarget("window");
    assert.equal(visible(find("nested")), false);
    assert.equal(visible(empty), true);
    scopeContext.setTarget("global");
    toggle.click();
    assert.equal(visible(find("nested")), false);
    assert.equal(visible(empty), true);
    all.click();
    assert.ok(all.classList.contains("selected"));
    assert.equal(filter.getAttribute("aria-pressed"), "false");
    assert.equal(visible(find("title")), true);
    assert.equal(visible(empty), false);
  });

  function expectMarkerInsideControlsGutter(marker, group) {
    const panelRect = settingsPanel.element.getBoundingClientRect();
    const markerRect = marker.getBoundingClientRect();
    const controlsRect = group.querySelector(":scope > .controls").getBoundingClientRect();
    assert.ok(markerRect.width > 0);
    assert.ok(markerRect.left >= panelRect.left);
    assert.ok(markerRect.right <= panelRect.right);
    assert.ok(controlsRect.left - markerRect.right >= 4);
    return markerRect;
  }

  for (const { name, padding, fontSize } of [
    { name: "compact sections", padding: 24, fontSize: 13 },
    { name: "narrow dock sections", padding: 12, fontSize: 13 },
    { name: "larger interface fonts", padding: 24, fontSize: 18 },
    { name: "unpadded language settings", padding: 0, fontSize: 13 },
  ]) {
    it(`keeps override controls aligned inside ${name}`, () => {
      settingsPanel.element.style.padding = `${padding}px`;
      settingsPanel.element.style.fontSize = `${fontSize}px`;
      const groups = ["title", "nested.title"].map((key) =>
        settingsPanel.element.querySelector(
          `.control-group[data-setting-key="settings-layout.${key}"]`,
        ),
      );
      const markerRects = groups.map((group) => {
        const toggle = group.querySelector(":scope > .scope-override-toggle");
        assert.equal(toggle.hidden, false);
        return expectMarkerInsideControlsGutter(toggle, group);
      });

      scopeContext.set(".source.js");
      groups.forEach((group, index) => {
        const toggle = group.querySelector(":scope > .scope-override-toggle");
        assert.equal(toggle.hidden, false);
        const toggleRect = expectMarkerInsideControlsGutter(toggle, group);
        assert.ok(Math.abs(toggleRect.left - markerRects[index].left) <= 1);
        assert.ok(Math.abs(toggleRect.top - markerRects[index].top) <= 1);
      });
    });
  }
});
