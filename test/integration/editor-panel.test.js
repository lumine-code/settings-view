const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const tick = require("../../spec/helpers/test-timers")();

const EditorPanel = require("../../lib/panels/editor-panel");
const scopeContext = require("../../lib/settings/scope-context");
const { forElement: selectBoxForElement } = require("../../lib/controls/select-box");

describe("EditorPanel", function () {
  let panel = null;

  const getValueForId = function (id) {
    const element = panel.element.querySelector(`#${id.replace(/\./g, "\\.")}`);
    if (element?.tagName === "INPUT") {
      return element.checked;
    } else if (element?.getAttribute("role") === "combobox") {
      return selectBoxForElement(element).value;
    } else if (element != null) {
      return element.getModel().getText();
    } else {
      return;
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

  beforeEach(function () {
    scopeContext.set(null);
    lumine.config.set("editor.boolean", true);
    lumine.config.set("editor.string", "hey");
    lumine.config.set("editor.object", { boolean: true, int: 3, string: "test" });
    lumine.config.set("editor.simpleArray", ["a", "b", "c"]);
    lumine.config.set("editor.complexArray", ["a", "b", { c: true }]);

    lumine.config.setSchema("", { type: "object" });

    return (panel = new EditorPanel());
  });

  it("automatically binds named fields to their corresponding config keys", function () {
    assert.ok(getValueForId("editor.boolean"));
    assert.equal(getValueForId("editor.string"), "hey");
    assert.ok(getValueForId("editor.object.boolean"));
    assert.equal(getValueForId("editor.object.int"), "3");
    assert.equal(getValueForId("editor.object.string"), "test");

    lumine.config.set("editor.boolean", false);
    lumine.config.set("editor.string", "hey again");
    lumine.config.set("editor.object.boolean", false);
    lumine.config.set("editor.object.int", 6);
    lumine.config.set("editor.object.string", "hi");

    assert.ok(!getValueForId("editor.boolean"));
    assert.equal(getValueForId("editor.string"), "hey again");
    assert.ok(!getValueForId("editor.object.boolean"));
    assert.equal(getValueForId("editor.object.int"), "6");
    assert.equal(getValueForId("editor.object.string"), "hi");

    setValueForId("editor.string", "oh hi");
    setValueForId("editor.boolean", true);
    setValueForId("editor.object.boolean", true);
    setValueForId("editor.object.int", 9);
    setValueForId("editor.object.string", "yo");

    assert.equal(lumine.config.get("editor.boolean"), true);
    assert.equal(lumine.config.get("editor.string"), "oh hi");
    assert.equal(lumine.config.get("editor.object.boolean"), true);
    assert.equal(lumine.config.get("editor.object.int"), 9);
    assert.equal(lumine.config.get("editor.object.string"), "yo");

    setValueForId("editor.string", "");
    setValueForId("editor.object.int", "");
    setValueForId("editor.object.string", "");

    assert.equal(lumine.config.get("editor.string"), "");
    assert.equal(lumine.config.get("editor.object.int"), 9);
    assert.equal(lumine.config.get("editor.object.string"), "");
  });

  it("does not save the config value until it has been changed to a new value", function (t) {
    const observeHandler = t.mock.fn();
    lumine.config.observe("editor.simpleArray", observeHandler);
    observeHandler.mock.resetCalls();

    tick(10000); // wait for contents-modified to be triggered
    assert.equal(observeHandler.mock.callCount(), 0);

    setValueForId("editor.simpleArray", 2);
    assert.ok(observeHandler.mock.callCount() > 0);
    observeHandler.mock.resetCalls();

    setValueForId("editor.simpleArray", 2);
    assert.equal(observeHandler.mock.callCount(), 0);
  });

  it("does not update the editor text unless the value it parses to changes", function () {
    setValueForId("editor.simpleArray", "a, b,");
    assert.deepEqual(lumine.config.get("editor.simpleArray"), ["a", "b"]);
    assert.equal(getValueForId("editor.simpleArray"), "a, b,");
  });

  it("only adds editors for arrays when all the values in the array are strings", function () {
    assert.equal(getValueForId("editor.simpleArray"), "a, b, c");
    assert.equal(getValueForId("editor.complexArray"), undefined);
    assert.equal(
      panel.element.querySelector('.scope-override-toggle[data-setting-key="editor.complexArray"]'),
      null,
    );

    setValueForId("editor.simpleArray", "a, d");

    assert.deepEqual(lumine.config.get("editor.simpleArray"), ["a", "d"]);
    assert.deepEqual(lumine.config.get("editor.complexArray"), ["a", "b", { c: true }]);
  });

  it("hides technical metadata", function () {
    assert.ok(
      panel.element.querySelector('[id="editor.nonWordCharacters"]') instanceof HTMLElement,
    );
    assert.ok(!(panel.element.querySelector('[id="editor.commentStart"]') instanceof HTMLElement));
    assert.ok(
      !(panel.element.querySelector('[id="editor.commentDelimiters"]') instanceof HTMLElement),
    );
  });
});
