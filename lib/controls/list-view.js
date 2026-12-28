const { isDeepStrictEqual } = require("node:util");

module.exports = class ListView {
  constructor(list, container, createView) {
    this.list = list;
    this.container = container;
    this.createView = createView;
    this.views = [];
    this.rows = new Map();
    this.subscription = list.onDidSetItems(() => this.reconcile());
    this.reconcile();
  }

  getViews() {
    return this.views;
  }

  filterViews(filterFn) {
    const items = this.list.getItems();
    return this.views.filter((_view, index) => filterFn(items[index]));
  }

  setFilter(filterFn) {
    let count = 0;
    const items = this.list.getItems();
    for (const [index, view] of this.views.entries()) {
      const hidden = !filterFn(items[index]);
      if (!hidden) count++;
      if (view.element.classList.contains("hidden") === hidden) continue;
      view.element.classList.toggle("hidden", hidden);
      view.element.style.display = hidden ? "none" : "";
    }
    return count;
  }

  reconcile() {
    if (this.destroyed) return;
    const items = this.list.itemsByKey;
    for (const [key, { row, view }] of this.rows) {
      if (items.has(key)) continue;
      this.rows.delete(key);
      row.remove();
      view.destroy();
    }

    const views = [];
    let cursor = this.container.firstElementChild;
    for (const [key, item] of items) {
      let entry = this.rows.get(key);
      // Inventory refreshes supply fresh objects even for unchanged packages.
      // Compare their input, not a card's mutable update and version state.
      if (!entry || !isDeepStrictEqual(entry.snapshot, item)) {
        const snapshot = { ...item };
        const view = this.createView(item);
        if (this.destroyed) {
          view.destroy();
          return;
        }
        const row = entry?.row ?? this.container.ownerDocument.createElement("div");
        if (!entry) row.className = "row";
        row.replaceChildren(view.element);
        entry?.view.destroy();
        entry = { row, view, snapshot };
        this.rows.set(key, entry);
      }

      views.push(entry.view);
      const { row } = entry;
      if (row === cursor) cursor = row.nextElementSibling;
      else if (row.parentNode === this.container) this.container.moveBefore(row, cursor);
      else this.container.insertBefore(row, cursor);
    }
    this.views = views;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.subscription.dispose();
    this.views = [];
    for (const { row, view } of this.rows.values()) {
      row.remove();
      view.destroy();
    }
    this.rows.clear();
  }
};
