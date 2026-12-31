// Cached sections and the Settings pane itself are hidden independently.
// Only observe visibility while a refresh is pending. A tab can be restored
// without focus or a size change, including in the same animation frame.
module.exports = class PanelRefresh {
  static hidden(element) {
    return element?.style.display === "none" || element?.hasAttribute("data-pane-layout-inactive");
  }

  constructor(element, refresh) {
    this.element = element;
    this.refresh = refresh;
  }

  request() {
    if (!this.refresh) return;
    const section = this.element.closest(".panels-item, .package-detail") ?? this.element;
    const owner = section.closest(".settings-view");
    if (PanelRefresh.hidden(section) || PanelRefresh.hidden(owner)) {
      if (this.observer) return;
      const Observer = section.ownerDocument.defaultView?.MutationObserver ?? MutationObserver;
      this.observer = new Observer(() => this.flush());
      const options = { attributeFilter: ["style", "data-pane-layout-inactive"] };
      this.observer.observe(section, options);
      if (owner) this.observer.observe(owner, options);
      return;
    }
    this.cancel();
    this.refresh();
  }

  flush() {
    if (this.observer) this.request();
  }

  cancel() {
    this.observer?.disconnect();
    this.observer = null;
  }

  dispose() {
    this.cancel();
    this.refresh = null;
  }
};
