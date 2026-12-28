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
        title: { type: "string", default: "A setting", description: "Text setting." },
        choice: { type: "string", enum: ["A", "B"], default: "A" },
        confirm: {
          type: "boolean",
          title: "Confirm Checkout HEAD Revision",
          description: "Checkbox setting.",
          default: true,
        },
        nested: {
          type: "object",
          allowLocal: false,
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

  it("limits the scope field and keeps the controls together on the right", () => {
    wrapper.style.width = "960px";
    const bounds = (selector) => wrapper.querySelector(selector).getBoundingClientRect();
    for (const gap of [8, 12]) {
      wrapper.style.setProperty("--ui-spacing", `${gap}px`);
      const field = bounds(".settings-scope-editor");
      const title = bounds(".settings-heading-label");
      assert.equal(bounds(".settings-scope-more").width, 0);
      assert.ok(title.right < bounds(".settings-local-toggle").left);
      assert.ok(Math.abs(title.top + title.height / 2 - (field.top + field.height / 2)) <= 1);
      assert.equal(field.left - bounds(".settings-local-toggle").right, gap);
      assert.equal(bounds(".settings-modified-filters").left - field.right, gap);
    }
    const field = bounds(".settings-scope-editor");
    const row = bounds(".settings-heading-row");
    wrapper.style.width = "1440px";
    const wider = bounds(".settings-scope-editor");
    assert.equal(wider.width, field.width);
    assert.equal(wider.right - field.right, bounds(".settings-heading-row").right - row.right);
    assert.equal(bounds(".settings-modified-filters").right, bounds(".settings-heading-row").right);
  });

  const find = (key) =>
    wrapper.querySelector(`.control-group[data-setting-key="settings-layout.${key}"]`);

  it("dims inherited dropdowns and mini editors once using the same input colors", () => {
    const select = find("choice").querySelector(".select-box");
    const editor = find("title").querySelector("lumine-text-editor");
    for (const target of ["global", "window"]) {
      scopeContext.setTarget(target);
      const dropdownStyle = getComputedStyle(select);
      const editorStyle = getComputedStyle(editor);
      assert.equal(select.disabled, true);
      assert.equal(editor.getModel().isReadOnly(), true);
      assert.equal(dropdownStyle.opacity, "1");
      assert.equal(editorStyle.opacity, "1");
      for (const property of ["color", "backgroundColor", "borderColor", "boxShadow"]) {
        assert.equal(dropdownStyle[property], editorStyle[property], property);
      }
    }
  });

  it("indents just the checkbox title and keeps its description aligned with text fields", () => {
    const row = find("confirm");
    const bounds = (selector) => row.querySelector(selector).getBoundingClientRect();
    for (const width of [440, 320]) {
      wrapper.style.width = `${width}px`;
      const description = bounds(".setting-description");
      const checkbox = bounds(".checkbox input");
      const title = bounds(".setting-title");
      assert.equal(description.left, checkbox.left);
      assert.equal(
        description.left,
        find("title").querySelector(".setting-description").getBoundingClientRect().left,
      );
      assert.ok(title.left > checkbox.right);
      assert.ok(description.top >= title.bottom);
      assert.equal(
        row.querySelector(".setting-title").textContent,
        "Confirm Checkout HEAD Revision",
      );
    }
  });

  it("opens the scope controls from a narrow heading without moving the settings", () => {
    const rect = (selector) => wrapper.querySelector(selector).getBoundingClientRect();
    const error = wrapper.querySelector(".settings-scope-error");
    const more = wrapper.querySelector(".settings-scope-more");
    for (const [width, spacing] of [
      [420, 10],
      [350, 10],
      [350, 12],
      [320, 10],
    ]) {
      wrapper.style.width = `${width}px`;
      wrapper.style.setProperty("--ui-spacing", `${spacing}px`);
      const start = rect(".section-body").top;
      assert.ok(more.getBoundingClientRect().width > 0);
      assert.equal(rect(".settings-scope-editor").width, 0);
      more.click();
      assert.equal(more.getAttribute("aria-expanded"), "true");
      assert.equal(rect(".section-body").top, start);
      error.textContent = width === 350 ? "Invalid scope" : "";
      const heading = rect(".settings-heading-label");
      const local = rect(".settings-local-toggle");
      const editor = rect(".settings-scope-editor");
      const filters = rect(".settings-modified-filters");
      assert.ok(editor.top >= heading.bottom);
      assert.ok(editor.width > 32, `scope field at ${width}px with ${spacing}px spacing`);
      assert.ok(local.right < editor.left && editor.right < filters.left);
      assert.ok(filters.right <= rect(".settings-heading-row").right + 1);
      for (const item of [local, filters]) {
        assert.ok(Math.abs(item.top + item.height / 2 - (editor.top + editor.height / 2)) <= 1);
      }
      if (error.textContent) assert.ok(error.getBoundingClientRect().top >= editor.bottom);
      lumine.commands.dispatch(
        wrapper.querySelector(".settings-scope-editor lumine-text-editor"),
        "core:cancel",
      );
      assert.equal(more.getAttribute("aria-expanded"), "false");
    }
  });

  it("keeps the same draft, target and filter when the header changes width", async () => {
    const more = wrapper.querySelector(".settings-scope-more");
    const picker = wrapper.querySelector(".settings-scope-editor lumine-text-editor").getModel();
    more.click();
    wrapper.querySelector(".settings-local-toggle").click();
    wrapper.querySelector(".settings-modified-filter").click();
    picker.setText(".source.js");
    await waitForFrames(() => more.getBoundingClientRect().width > 0);
    wrapper.style.width = "960px";
    await waitForFrames(() => more.getAttribute("aria-expanded") === "false");
    assert.equal(picker.getText(), ".source.js");
    assert.equal(scopeContext.getTarget(), "window");
    assert.equal(scopeContext.getModifiedOnly(), true);
    wrapper.style.width = "420px";
    more.click();
    assert.equal(
      wrapper.querySelector(".settings-scope-editor lumine-text-editor").getModel(),
      picker,
    );
    wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    assert.equal(more.getAttribute("aria-expanded"), "false");
  });

  it("filters nested groups live and reports an empty scope", () => {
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

  it("shows a ban icon in place of a global-only setting's checkbox in window mode", () => {
    const restricted = find("nested.title");
    const editable = find("title");
    const toggle = restricted.querySelector(":scope > .scope-override-toggle");
    const normalToggle = editable.querySelector(":scope > .scope-override-toggle");
    const original = expectMarkerInsideControlsGutter(toggle, restricted);
    const normal = expectMarkerInsideControlsGutter(normalToggle, editable);

    scopeContext.setTarget("window");
    assert.equal(toggle.hidden, true);
    assert.equal(toggle.getClientRects().length, 0);
    const icon = restricted.querySelector(":scope > .setting-local-unavailable.icon-circle-slash");
    assert.ok(icon);
    const replacement = expectMarkerInsideControlsGutter(icon, restricted);
    assert.ok(Math.abs(replacement.left - original.left) <= 1);
    assert.ok(Math.abs(replacement.top - original.top) <= 1);
    assert.equal(normalToggle.disabled, false);
    assert.equal(expectMarkerInsideControlsGutter(normalToggle, editable).left, normal.left);

    scopeContext.setTarget("global");
    assert.equal(icon.getClientRects().length, 0);
    assert.equal(toggle.hidden, false);
    assert.equal(toggle.disabled, false);
    assert.equal(expectMarkerInsideControlsGutter(toggle, restricted).left, original.left);
  });

  it("wraps the full inherited value in the window editor's hover tooltip", async () => {
    const value = "<pattern>" + "x".repeat(220);
    lumine.config.set("settings-layout.title", value);
    scopeContext.setTarget("window");
    const container = find("title").querySelector(".editor-container");
    container.dispatchEvent(new MouseEvent("mouseenter"));
    const tooltip = await conditionPromise(() =>
      document.querySelector(".settings-value-tooltip .tooltip-inner"),
    );
    assert.equal(tooltip.textContent, `Global: ${value}`);
    assert.ok(tooltip.scrollWidth <= tooltip.clientWidth);
    const bounds = tooltip.getBoundingClientRect();
    assert.ok(bounds.left >= 0 && bounds.right <= window.innerWidth);
  });

  for (const { name, padding, fontSize } of [
    { name: "compact sections", padding: 24, fontSize: 13 },
    { name: "narrow dock sections", padding: 12, fontSize: 13 },
    { name: "larger interface fonts", padding: 24, fontSize: 18 },
    { name: "unpadded language settings", padding: 0, fontSize: 13 },
  ]) {
    it(`keeps override controls aligned inside ${name}`, () => {
      settingsPanel.element.style.padding = `${padding}px`;
      settingsPanel.element.style.fontSize = `${fontSize}px`;
      const groups = ["title", "nested.title"].map(find);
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
