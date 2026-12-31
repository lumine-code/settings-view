const etch = require("@lumine-code/etch");
const { dom } = etch;

module.exports = class SystemPanel {
  constructor({ shell, uri }) {
    this.Shell = shell ? require("./system-windows-panel") : null;
    this.URI = uri ? require("./uri-handler-panel") : null;
    etch.initialize(this);
    this.navigation = lumine.scrollbars.bindNavigation(this.element, { wheel: true });
  }
  render() {
    const { Shell, URI } = this;
    return dom(
      "div",
      { className: "panels-item", tabIndex: "0", dataset: { scrollbarKind: "panel" } },
      Shell ? dom(Shell, { ref: "shell" }) : null,
      URI ? dom(URI, { ref: "uri" }) : null,
    );
  }
  revealURI() {
    this.refs.uri?.element.scrollIntoView({ block: "start" });
  }
  show() {
    this.element.style.display = "";
  }
  focus() {
    this.element.focus({ preventScroll: true });
  }
  update() {}
  destroy() {
    this.navigation.dispose();
    return etch.destroy(this);
  }
};
