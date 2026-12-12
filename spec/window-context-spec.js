describe("Settings rendering in editor windows", () => {
  let panel;
  beforeEach(async () => {
    jasmine.useRealClock();
    jasmine.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("settings-view");
  });
  afterEach(async () => {
    panel?.destroy();
    await lumine.workspace.discardEditorWindows();
  });
  it("moves an unfinished keybinding render to the destination frame queue", async () => {
    const KeybindingsPanel = require("../lib/keybindings-panel");
    const actual = lumine.keymaps.getKeyBindings()[0];
    const bindings = Array.from({ length: 151 }, (_, index) => ({
      ...actual,
      command: "test:binding-" + index,
      keystrokes: "ctrl-" + index,
    }));
    spyOn(lumine.keymaps, "getKeyBindings").and.returnValue(bindings);
    const frames = spyOn(window, "requestAnimationFrame").and.callThrough();
    panel = new KeybindingsPanel();
    const original = frames.calls.mostRecent();
    window.cancelAnimationFrame(original.returnValue);
    expect(panel.renderFrame.pending).toBeTrue();
    const schedule = spyOn(panel.renderFrame, "schedule").and.callThrough();
    const item = {
      canCopy: () => false,
      getTitle: () => "Keybindings native rendering",
      element: panel.element,
    };
    await lumine.workspace.open(item);
    expect(panel.element.ownerDocument.defaultView).toBe(window);
    const extra = await lumine.workspace.detachItem(item);
    expect(panel.element.ownerDocument).toBe(extra.getDocument());
    expect(schedule.calls.mostRecent().args[0]).toBe(extra.getDocument().defaultView);
    const count = panel.refs.keybindingRows.children.length;
    original.args[0](0);
    expect(panel.refs.keybindingRows.children.length).toBe(count);
    await conditionPromise(() => !panel.renderFrame.pending);
    expect(panel.refs.keybindingRows.querySelectorAll("tr").length).toBe(151);
    await lumine.workspace.attachWindow(extra);
  });
});
