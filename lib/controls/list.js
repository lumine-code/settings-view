const { Emitter } = require("lumine");

module.exports = class List {
  // * `key` the name of the property identifying an item, or a {Function} that
  //   returns an item's identity. Items sharing an identity collapse into one
  //   entry, so a list that can hold several items with the same name — two
  //   directories providing the same package, say — keys on something unique.
  constructor(key) {
    this.key = key;
    this.items = [];
    this.itemsByKey = new Map();
    this.emitter = new Emitter();
  }

  getItems() {
    return this.items;
  }

  filterItems(filterFn) {
    const result = [];
    for (const item of this.items) {
      if (filterFn(item)) {
        result.push(item);
      }
    }
    return result;
  }

  keyForItem(item) {
    return typeof this.key === "function" ? this.key(item) : item[this.key];
  }

  setItems(items) {
    const previous = this.itemsByKey;
    const next = new Map();
    for (const item of items) {
      const key = this.keyForItem(item);
      if (!next.has(key)) next.set(key, item);
    }
    this.itemsByKey = next;
    this.items = Array.from(next.values());
    for (const [key, item] of next) {
      if (!previous.has(key)) this.emitter.emit("did-add-item", item);
    }
    for (const [key, item] of previous) {
      if (!next.has(key)) this.emitter.emit("did-remove-item", item);
    }
    // A refresh can change order or metadata without adding or removing a key.
    this.emitter.emit("did-set-items");
  }

  onDidSetItems(callback) {
    return this.emitter.on("did-set-items", callback);
  }

  onDidAddItem(callback) {
    return this.emitter.on("did-add-item", callback);
  }

  onDidRemoveItem(callback) {
    return this.emitter.on("did-remove-item", callback);
  }
};
