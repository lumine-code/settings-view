const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const List = require("../../lib/controls/list");
const ListView = require("../../lib/controls/list-view");

describe("ListView", () => {
  let [list, view, container] = [];

  beforeEach(() => {
    list = new List("name");
    container = document.createElement("div");
    return (view = new ListView(list, container, function (item) {
      const element = document.createElement("div");
      element.classList.add(item.name);
      element.textContent = `${item.name}|${item.text}`;
      return {
        element,
        destroy() {
          return element.remove();
        },
      };
    }));
  });

  afterEach(() => view.destroy());

  it("keeps the DOM and filtered views in model order after inserts and moves", () => {
    const a = { name: "a", text: "A" };
    const b = { name: "b", text: "B" };
    const c = { name: "c", text: "C" };
    list.setItems([a, c]);
    const originalA = container.querySelector(".a");
    const originalC = container.querySelector(".c");
    list.setItems([a, b, c]);
    assert.equal(container.textContent, "a|Ab|Bc|C");
    list.setItems([c, b, a]);
    assert.equal(container.textContent, "c|Cb|Ba|A");
    assert.deepEqual(
      view.getViews().map((entry) => entry.element),
      [originalC, container.querySelector(".b"), originalA],
    );
    assert.deepEqual(
      view.filterViews((item) => item !== b).map((entry) => entry.element),
      [originalC, originalA],
    );
  });

  it("refreshes only changed records and releases retired views once", (t) => {
    const a = { name: "a", text: "first" };
    const b = { name: "b", text: "second", data: { version: 1 } };
    list.setItems([a, b]);
    const [old, kept] = view.getViews();
    const destroy = t.mock.method(old, "destroy");
    const create = t.mock.method(view, "createView");
    list.setItems([
      { ...a, text: "updated" },
      { ...b, data: { version: 1 } },
    ]);
    assert.equal(create.mock.callCount(), 1);
    assert.equal(destroy.mock.callCount(), 1);
    assert.equal(container.querySelector(".a").textContent, "a|updated");
    assert.equal(view.getViews()[1], kept);
    list.setItems([b]);
    assert.equal(destroy.mock.callCount(), 1);
    assert.equal(container.firstElementChild.firstElementChild, kept.element);
  });

  it("does not mutate unchanged rows when an equivalent refresh repeats the filter", () => {
    const a = { name: "a", text: "A" };
    const b = { name: "b", text: "B" };
    const matches = (item) => item.name === "b";
    list.setItems([a, b]);
    view.setFilter(matches);
    const observer = new MutationObserver(() => {});
    observer.observe(container, { childList: true, attributes: true, subtree: true });
    try {
      list.setItems([{ ...a }, { ...b }]);
      view.setFilter(matches);
      assert.deepEqual(observer.takeRecords(), []);
      assert.ok(container.querySelector(".a").classList.contains("hidden"));
      assert.ok(!container.querySelector(".b").classList.contains("hidden"));
    } finally {
      observer.disconnect();
    }
  });

  it("updates the list when the items are changed", () => {
    assert.equal(container.children.length, 0);

    let items = [
      { name: "one", text: "a" },
      { name: "two", text: "b" },
    ];
    list.setItems(items);
    assert.equal(container.children.length, 2);
    assert.equal(container.querySelector(".one").textContent, "one|a");
    assert.equal(container.querySelector(".two").textContent, "two|b");

    items = [
      { name: "three", text: "c" },
      { name: "two", text: "b" },
    ];
    list.setItems(items);
    assert.equal(container.children.length, 2);
    assert.ok(!(container.querySelector(".one") instanceof HTMLElement));
    assert.equal(container.querySelector(".two").textContent, "two|b");
    assert.equal(container.querySelector(".three").textContent, "three|c");
  });

  it("filters views", () => {
    const items = [
      { name: "one", text: "", filterText: "x" },
      { name: "two", text: "", filterText: "y" },
      { name: "three", text: "", filterText: "x" },
      { name: "four", text: "", filterText: "z" },
    ];

    list.setItems(items);
    const views = view.filterViews((item) => item.filterText === "x");

    assert.equal(views.length, 2);
    assert.equal(views[0].element.textContent, "one|");
    assert.equal(views[1].element.textContent, "three|");
  });

  it("filters views after an update", () => {
    let items = [
      { name: "one", text: "", filterText: "x" },
      { name: "two", text: "", filterText: "y" },
      { name: "three", text: "", filterText: "x" },
      { name: "four", text: "", filterText: "z" },
    ];
    list.setItems(items);

    items = [
      { name: "one", text: "", filterText: "x" },
      { name: "two", text: "", filterText: "y" },
      { name: "three", text: "", filterText: "x" },
      { name: "four", text: "", filterText: "z" },
    ];
    list.setItems(items);
    const views = view.filterViews((item) => item.filterText === "x");

    assert.equal(views.length, 2);
    assert.equal(views[0].element.textContent, "one|");
    assert.equal(views[1].element.textContent, "three|");
  });
});
