const { Disposable } = require("lumine");

module.exports = class CollapsibleSectionPanel {
  handleEvents() {
    const handler = (e) => {
      const target = e.target.closest(".sub-section .has-items");
      if (target) {
        target.parentNode.classList.toggle("collapsed");
      }
    };
    this.element.addEventListener("click", handler);
    return new Disposable(() => this.element.removeEventListener("click", handler));
  }
};
