const etch = require("@lumine-code/etch");
const { byId } = require("../navigation");
const SettingsPanel = require("../settings/settings-panel");

// General, Editor and Git share a scrollport and one schema-driven form.
// The navigation entry owns both the settings namespace and its icon.
module.exports = class CategoryPanel {
  constructor(id) {
    this.category = byId.get(id);
    etch.initialize(this);
    this.navigation = lumine.scrollbars.bindNavigation(this.element, { wheel: true });
  }

  destroy() {
    this.navigation.dispose();
    return etch.destroy(this);
  }

  update() {}

  render() {
    const { namespace, icon } = this.category;
    return etch.dom(
      "div",
      { tabIndex: "0", className: "panels-item", dataset: { scrollbarKind: "panel" } },
      etch.dom(SettingsPanel, { ref: "panel", namespace, icon }),
    );
  }

  focus() {
    this.element.focus({ preventScroll: true });
  }

  show() {
    this.element.style.display = "";
  }
};
