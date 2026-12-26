const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const stopCommandPropagation = require("../../lib/stop-command-propagation");

describe("Settings scrollbar navigation activity", () => {
  it("signals owned viewport commands without observing arbitrary keyboard input", (t) => {
    const element = document.createElement("div");
    const registration = lumine.scrollbars.bindNavigation(element);
    const reveal = t.mock.method(lumine.scrollbars, "reveal", () => {});
    try {
      lumine.commands.dispatch(element, "core:move-down");
      assert.deepEqual(
        reveal.mock.calls.map((call) => call.arguments),
        [[element]],
      );
      reveal.mock.resetCalls();
      element.dispatchEvent(new KeyboardEvent("keydown", { key: "q", bubbles: true }));
      lumine.commands.dispatch(element, "unrelated:unhandled");
      assert.equal(reveal.mock.callCount(), 0);
    } finally {
      registration.dispose();
      lumine.scrollbars.documents.get(document)?.controllers.get(element)?.dispose();
    }
  });

  it("keeps input picker commands outside scrollbar activity", (t) => {
    const element = document.createElement("div");
    const openPicker = t.mock.fn();
    const registration = lumine.commands.add(
      element,
      stopCommandPropagation({ "core:move-down": openPicker }),
    );
    const reveal = t.mock.method(lumine.scrollbars, "reveal", () => {});
    try {
      lumine.commands.dispatch(element, "core:move-down");
      assert.equal(openPicker.mock.callCount(), 1);
      assert.equal(reveal.mock.callCount(), 0);
    } finally {
      registration.dispose();
    }
  });
});
