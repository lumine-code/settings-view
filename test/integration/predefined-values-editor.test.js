const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const PredefinedValuesEditor = require("../../lib/predefined-values-editor");

describe("PredefinedValuesEditor", () => {
  let editor;

  beforeEach(() => {
    editor = new PredefinedValuesEditor({
      text: ".source.js",
      placeholderText: "Enter a selector",
      values: [{ value: "", label: "Default" }, ".source.js", ".source.python"],
    });
  });

  afterEach(() => editor.destroy());

  it("renders a mini TextEditor backed by the shared SelectBox", () => {
    assert.equal(editor.editor.isMini(), true);
    assert.equal(editor.getText(), ".source.js");
    assert.ok(editor.select.element.classList.contains("select-box"));
    assert.ok(!editor.button.classList.contains("icon-chevron-down"));
    assert.ok(editor.button.querySelector(".select-box-arrow") instanceof HTMLElement);
    assert.equal(editor.select.value, ".source.js");
  });

  it("opens the shared picker from the arrow button", async (t) => {
    t.mock.method(editor.select, "open");
    editor.button.click();
    await Promise.resolve();
    assert.ok(editor.select.open.mock.callCount() > 0);
  });

  it("uses the whole editor width as the popup's minimum", async (t) => {
    document.body.appendChild(editor.element);
    const getBoundingClientRectResult = {
      left: 20,
      right: 220,
      top: 20,
      bottom: 50,
      width: 200,
      height: 30,
    };
    t.mock.method(editor.element, "getBoundingClientRect", () => getBoundingClientRectResult);
    await editor.openPicker();
    assert.equal(document.querySelector(".select-box-list").getBoundingClientRect().width, 200);
  });

  it("writes a selected predefined value into the TextEditor and commits it", (t) => {
    const committed = t.mock.fn();
    editor.onDidCommit(committed);
    editor.select.setValue(".source.python", { emit: true });
    assert.equal(editor.getText(), ".source.python");
    assert.ok(
      committed.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [".source.python"])),
    );
  });

  it("does not select an unrelated predefined value for custom text", () => {
    editor.setText(".custom.scope");
    assert.equal(editor.select.value, ".custom.scope");
    assert.equal(editor.select.items.find((item) => item.value === ".custom.scope").disabled, true);
  });

  it("does not commit when an auxiliary input keeps focus after a deferred focus-out", async (t) => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    const item = {
      element: editor.element,
      getTitle: () => "Predefined value",
      canCopy: () => false,
    };
    await lumine.workspace.open(item);
    const extra = await lumine.workspace.detachItem(item);
    try {
      editor.focus();
      const committed = t.mock.fn();
      editor.onDidCommit(committed);
      editor.element.dispatchEvent(
        new (extra.getDOMWindow().FocusEvent)("focusout", { bubbles: true }),
      );
      await Promise.resolve();
      assert.equal(committed.mock.callCount(), 0);
    } finally {
      await lumine.workspace.discardEditorWindows();
    }
  });
});
