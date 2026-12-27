const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const List = require("../../lib/controls/list");

describe("List", () => {
  let list = null;

  beforeEach(() => (list = new List("name")));

  it("emits add and remove events when setting items", (t) => {
    const addHandler = t.mock.fn();
    const removeHandler = t.mock.fn();
    list.onDidAddItem(addHandler);
    list.onDidRemoveItem(removeHandler);

    let items = [
      { name: "one", text: "a" },
      { name: "two", text: "b" },
    ];
    list.setItems(items);
    assert.equal(addHandler.mock.callCount(), 2);
    assert.equal(removeHandler.mock.callCount(), 0);

    addHandler.mock.resetCalls();
    removeHandler.mock.resetCalls();

    items = [
      { name: "three", text: "c" },
      { name: "two", text: "b" },
    ];
    list.setItems(items);
    assert.equal(addHandler.mock.callCount(), 1);
    assert.equal(removeHandler.mock.callCount(), 1);
    assert.deepEqual(addHandler.mock.calls.at(-1).arguments[0], { name: "three", text: "c" });
    assert.deepEqual(removeHandler.mock.calls.at(-1).arguments[0], { name: "one", text: "a" });
    assert.deepEqual(list.getItems(), items);

    addHandler.mock.resetCalls();
    removeHandler.mock.resetCalls();
    items.push({ name: "four" });
    list.setItems(items);
    assert.equal(addHandler.mock.callCount(), 1);
  });
});
