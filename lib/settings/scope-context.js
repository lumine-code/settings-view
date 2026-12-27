const { Emitter } = require("lumine");

class ScopeContext {
  constructor() {
    this.emitter = new Emitter();
    this.selector = null;
    this.target = "global";
    this.modifiedOnly = false;
  }

  get() {
    return this.selector;
  }

  set(selector) {
    if (typeof selector === "string") selector = selector.trim();
    if (selector === "*") selector = null;
    selector = selector || null;
    if (selector === this.selector) return;
    this.selector = selector;
    this.emitter.emit("did-change", selector);
  }

  onDidChange(callback) {
    return this.emitter.on("did-change", callback);
  }

  getModifiedOnly() {
    return this.modifiedOnly;
  }

  setModifiedOnly(modifiedOnly) {
    if (this.modifiedOnly === modifiedOnly) return;
    this.modifiedOnly = modifiedOnly;
    this.emitter.emit("did-change-modified-only", modifiedOnly);
  }

  onDidChangeModifiedOnly(callback) {
    return this.emitter.on("did-change-modified-only", callback);
  }

  getTarget() {
    return this.target;
  }

  setTarget(target) {
    if (target !== "global" && target !== "window") {
      throw new TypeError("Settings target must be 'global' or 'window'");
    }
    if (target === this.target) return;
    this.target = target;
    this.emitter.emit("did-change-target", target);
  }

  onDidChangeTarget(callback) {
    return this.emitter.on("did-change-target", callback);
  }
}

module.exports = new ScopeContext();
