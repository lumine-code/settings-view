/** @jsx etch.dom */
const { CompositeDisposable } = require("lumine");
const etch = require("@lumine-code/etch");
const SettingsPanel = require("../settings/settings-panel");

module.exports = class GeneralPanel {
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
    return (
      <div tabIndex="0" className="panels-item" dataset={{ scrollbarKind: "panel" }}>
        <SettingsPanel ref="panel" namespace="core" icon="settings" />
      </div>
    );
  }

  focus() {
    this.element.focus();
  }

  show() {
    this.element.style.display = "";
  }
};
