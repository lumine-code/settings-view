const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const tick = require("../../spec/helpers/test-timers")();

const GeneralPanel = require("../../lib/panels/general-panel");
const scopeContext = require("../../lib/settings/scope-context");
const { forElement: selectBoxForElement } = require("../../lib/controls/select-box");

it("inherits Core scrolling before an Editor override and after reset", async (t) => {
  const EditorPanel = require("../../lib/panels/editor-panel");
  scopeContext.set(null);
  const core = new GeneralPanel();
  const editor = new EditorPanel();
  t.after(async () => {
    await core.destroy();
    await editor.destroy();
  });
  globalThis.attachToDOM(core.element);
  globalThis.attachToDOM(editor.element);
  for (const [panel, namespace] of [
    [core, "core"],
    [editor, "editor"],
  ]) {
    for (const name of [
      "smoothScrolling",
      "wheelScrollDuration",
      "wheelScrollMultiplier",
      "altWheelScrollMultiplier",
      "commandScrollDuration",
      "commandScrollDistance",
    ]) {
      const key = `${namespace}.${name}`;
      assert.ok(panel.element.querySelector(`[id="${key}"]`), key);
    }
  }
  const lists = core.element.querySelector('[id="core.smoothScrolling"]');
  const text = editor.element.querySelector('[id="editor.smoothScrolling"]');
  const middle = editor.element.querySelector('[id="editor.middleClickScroll"]');
  assert.equal(middle.closest(".settings-chapter"), text.closest(".settings-chapter"));
  assert.equal(middle.checked, true);
  assert.equal(core.element.querySelector('[id="core.middleClickScroll"]'), null);
  const override = (panel, key) =>
    panel.element.querySelector(`.scope-override-toggle[data-setting-key="${key}"]`);
  const editorOverride = override(editor, "editor.smoothScrolling");
  override(editor, "editor.middleClickScroll").click();
  middle.click();
  assert.equal(lumine.config.get("editor.middleClickScroll"), false);
  override(core, "core.smoothScrolling").click();
  lists.click();
  assert.equal(lumine.config.get("core.smoothScrolling"), false);
  assert.equal(text.checked, false);
  assert.equal(editorOverride.checked, false);
  editorOverride.click();
  text.click();
  assert.equal(lists.checked, false);
  assert.equal(text.checked, true);
  lumine.config.set("core.smoothScrolling", true);
  lumine.config.set("core.smoothScrolling", false);
  assert.equal(text.checked, true);
  editorOverride.click();
  assert.equal(text.checked, false);
  assert.equal(editorOverride.checked, false);
});

describe("GeneralPanel", () => {
  let panel = null;

  const getValueForId = function (id) {
    const element = panel.element.querySelector(`#${id.replace(/\./g, "\\.")}`);
    if (element.tagName === "INPUT") {
      return element.checked;
    } else if (element.getAttribute("role") === "combobox") {
      return selectBoxForElement(element).value;
    } else {
      return element.getModel().getText();
    }
  };

  const setValueForId = function (id, value) {
    const element = panel.element.querySelector(`#${id.replace(/\./g, "\\.")}`);
    if (element.tagName === "INPUT") {
      element.checked = value;
      return element.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (element.getAttribute("role") === "combobox") {
      return selectBoxForElement(element).setValue(value, { emit: true });
    } else {
      element.getModel().setText(value?.toString());
      return tick(10000); // wait for contents-modified to be triggered
    }
  };

  beforeEach(() => {
    scopeContext.set(null);
    lumine.config.set("core.enum", 4);
    lumine.config.set("core.int", 22);
    lumine.config.set("core.float", 0.1);

    lumine.config.setSchema("", { type: "object" });
    lumine.config.setSchema("core.enum", {
      type: "integer",
      default: 2,
      enum: [2, 4, 6, 8],
    });

    panel = new GeneralPanel();
  });

  it("automatically binds named fields to their corresponding config keys", () => {
    assert.equal(getValueForId("core.enum"), 4);
    assert.equal(getValueForId("core.int"), "22");
    assert.equal(getValueForId("core.float"), "0.1");

    lumine.config.set("core.enum", 6);
    lumine.config.set("core.int", 222);
    lumine.config.set("core.float", 0.11);

    assert.equal(getValueForId("core.enum"), 6);
    assert.equal(getValueForId("core.int"), "222");
    assert.equal(getValueForId("core.float"), "0.11");

    setValueForId("core.enum", 2);
    setValueForId("core.int", 90);
    setValueForId("core.float", 89.2);

    assert.equal(lumine.config.get("core.enum"), 2);
    assert.equal(lumine.config.get("core.int"), 90);
    assert.equal(lumine.config.get("core.float"), 89.2);

    setValueForId("core.int", "");
    setValueForId("core.float", "");

    assert.equal(lumine.config.get("core.int"), 90);
    assert.equal(lumine.config.get("core.float"), 89.2);
  });

  it("matches config SelectBox popup font sizes to their triggers", () => {
    const selectElement = panel.element.querySelector('[id="core.enum"]');
    const selectBox = selectBoxForElement(selectElement);

    assert.ok(selectElement.classList.contains("form-control"));
    assert.equal(selectBox.options.matchTriggerFontSize, true);
  });

  it("does not save the config value until it has been changed to a new value", (t) => {
    const observeHandler = t.mock.fn();
    lumine.config.observe("core.int", observeHandler);
    observeHandler.mock.resetCalls();

    tick(10000); // wait for contents-modified to be triggered
    assert.equal(observeHandler.mock.callCount(), 0);

    setValueForId("core.int", 2);
    assert.ok(observeHandler.mock.callCount() > 0);
    observeHandler.mock.resetCalls();

    setValueForId("core.int", 2);
    assert.equal(observeHandler.mock.callCount(), 0);
  });

  it("does not update the editor text unless the value it parses to changes", () => {
    setValueForId("core.int", "2.");
    assert.equal(lumine.config.get("core.int"), 2);
    assert.equal(getValueForId("core.int"), "2.");
  });
});
