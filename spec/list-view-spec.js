const List = require("../lib/list");
const ListView = require("../lib/list-view");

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
    expect(container.textContent).toBe("a|Ab|Bc|C");
    list.setItems([c, b, a]);
    expect(container.textContent).toBe("c|Cb|Ba|A");
    expect(view.getViews().map((entry) => entry.element)).toEqual([
      originalC,
      container.querySelector(".b"),
      originalA,
    ]);
    expect(view.filterViews((item) => item !== b).map((entry) => entry.element)).toEqual([
      originalC,
      originalA,
    ]);
  });

  it("refreshes only changed records and releases retired views once", () => {
    const a = { name: "a", text: "first" };
    const b = { name: "b", text: "second", data: { version: 1 } };
    list.setItems([a, b]);
    const [old, kept] = view.getViews();
    const destroy = spyOn(old, "destroy").and.callThrough();
    const create = spyOn(view, "createView").and.callThrough();
    list.setItems([
      { ...a, text: "updated" },
      { ...b, data: { version: 1 } },
    ]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".a").textContent).toBe("a|updated");
    expect(view.getViews()[1]).toBe(kept);
    list.setItems([b]);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(container.firstElementChild.firstElementChild).toBe(kept.element);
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
      expect(observer.takeRecords()).toEqual([]);
      expect(container.querySelector(".a")).toHaveClass("hidden");
      expect(container.querySelector(".b")).not.toHaveClass("hidden");
    } finally {
      observer.disconnect();
    }
  });

  it("updates the list when the items are changed", () => {
    expect(container.children.length).toBe(0);

    let items = [
      { name: "one", text: "a" },
      { name: "two", text: "b" },
    ];
    list.setItems(items);
    expect(container.children.length).toBe(2);
    expect(container.querySelector(".one").textContent).toBe("one|a");
    expect(container.querySelector(".two").textContent).toBe("two|b");

    items = [
      { name: "three", text: "c" },
      { name: "two", text: "b" },
    ];
    list.setItems(items);
    expect(container.children.length).toBe(2);
    expect(container.querySelector(".one")).not.toExist();
    expect(container.querySelector(".two").textContent).toBe("two|b");
    expect(container.querySelector(".three").textContent).toBe("three|c");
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

    expect(views).toHaveLength(2);
    expect(views[0].element.textContent).toBe("one|");
    expect(views[1].element.textContent).toBe("three|");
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

    expect(views).toHaveLength(2);
    expect(views[0].element.textContent).toBe("one|");
    expect(views[1].element.textContent).toBe("three|");
  });
});
