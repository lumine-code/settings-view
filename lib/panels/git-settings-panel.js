const { CompositeDisposable } = require("lumine");
const etch = require("@lumine-code/etch");
const { dom } = etch;
const SettingsPanel = require("../settings/settings-panel");

module.exports = class GitSettingsPanel {
  constructor() {
    etch.initialize(this);
    this.subscriptions = new CompositeDisposable();
    this.subscriptions.add(lumine.scrollbars.bindNavigation(this.element, { wheel: true }));
  }

  destroy() {
    this.subscriptions.dispose();
    return etch.destroy(this);
  }

  update() {}

  render() {
    return dom(
      "div",
      { tabIndex: "0", className: "panels-item", dataset: { scrollbarKind: "panel" } },
      dom(SettingsPanel, { namespace: "git", icon: "git-branch" }),
    );
  }

  focus() {
    this.element.focus();
  }

  show() {
    this.element.style.display = "";
  }
};
