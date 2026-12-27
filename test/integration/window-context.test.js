const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Settings rendering in editor windows", () => {
  let panel;
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("settings-view");
  });
  afterEach(async () => {
    panel?.destroy();
    await lumine.workspace.discardEditorWindows();
  });
  it("moves an unfinished keybinding render to the destination frame queue", async (t) => {
    const KeybindingsPanel = require("../../lib/panels/keybindings-panel");
    const actual = lumine.keymaps.getKeyBindings()[0];
    const bindings = Array.from({ length: 151 }, (_, index) => ({
      ...actual,
      command: "test:binding-" + index,
      keystrokes: "ctrl-" + index,
    }));
    const getKeyBindingsResult = bindings;
    t.mock.method(lumine.keymaps, "getKeyBindings", () => getKeyBindingsResult);
    const frames = t.mock.method(window, "requestAnimationFrame");
    panel = new KeybindingsPanel();
    const original = frames.mock.calls.at(-1);
    window.cancelAnimationFrame(original.result);
    assert.equal(panel.renderFrame.pending, true);
    const schedule = t.mock.method(panel.renderFrame, "schedule");
    const item = {
      canCopy: () => false,
      getTitle: () => "Keybindings native rendering",
      element: panel.element,
    };
    await lumine.workspace.open(item);
    assert.equal(panel.element.ownerDocument.defaultView, window);
    const extra = await lumine.workspace.detachItem(item);
    assert.equal(panel.element.ownerDocument, extra.getDocument());
    assert.equal(schedule.mock.calls.at(-1).arguments[0], extra.getDocument().defaultView);
    const count = panel.refs.keybindingRows.children.length;
    original.arguments[0](0);
    assert.equal(panel.refs.keybindingRows.children.length, count);
    await conditionPromise(() => !panel.renderFrame.pending);
    assert.equal(panel.refs.keybindingRows.querySelectorAll("tr").length, 151);
    await lumine.workspace.attachWindow(extra);
  });
});
