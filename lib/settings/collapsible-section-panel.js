const readInput = require("./read-input");
const { Disposable } = require("lumine");
const { loadingDelay } = require("../utils");

module.exports = class CollapsibleSectionPanel {
  // A refresh leaves the existing lists in place. Only the initial load
  // needs placeholders, and only if the installed package scan is slow.
  startLoading() {
    if (this.packages || this.loadingTimer != null) return;
    const areas = [
      this.refs.installedLoadingArea,
      this.refs.coreLoadingArea,
      this.refs.devLoadingArea,
    ];
    this.loadingAreas = areas;
    for (const area of areas) area.style.display = "none";
    this.loadingTimer = setTimeout(() => {
      for (const area of areas) area.style.display = "";
    }, loadingDelay);
  }

  stopLoading() {
    if (this.loadingTimer == null) return;
    clearTimeout(this.loadingTimer);
    this.loadingTimer = null;
    for (const area of this.loadingAreas) {
      if (this.packages) area.remove();
      else area.style.display = "none";
    }
    this.loadingAreas = null;
  }

  notHiddenCardsLength(sectionElement) {
    return sectionElement.querySelectorAll(".package-card:not(.hidden)").length;
  }

  updateSectionCount(headerElement, countElement, packageCount, totalCount) {
    if (totalCount != null) {
      countElement.textContent = `${packageCount}/${totalCount}`;
    } else {
      countElement.textContent = packageCount;
    }

    if (packageCount > 0) {
      headerElement.classList.add("has-items");
    } else {
      // A section listing nothing is spaced like a collapsed one. The
      // container's bottom gap separates the last card from the next
      // heading, and an empty section has no card to separate.
      headerElement.parentElement.classList.add("empty");
    }
  }

  updateSectionCounts() {
    this.resetSectionHasItems();

    const filterText = readInput(this.refs.filterEditor);
    if (filterText === null) return;
    if (filterText === "") {
      this.updateUnfilteredSectionCounts();
    } else {
      this.updateFilteredSectionCounts();
    }
  }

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

  resetCollapsibleSections(headerSections) {
    for (const headerSection of headerSections) {
      this.resetCollapsibleSection(headerSection);
    }
  }

  resetCollapsibleSection(headerSection) {
    headerSection.classList.remove("has-items");
    headerSection.parentElement.classList.remove("empty");
  }
};
