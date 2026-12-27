const scopeContext = require("./scope-context");

module.exports = function bindModifiedFilter(element, onChange) {
  element.classList.add("btn-group", "settings-modified-filters");
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", "Filter settings by modification");

  function button(label, modified) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = modified ? "btn settings-modified-filter" : "btn settings-all-filter";
    item.textContent = label;
    item.addEventListener("click", () => scopeContext.setModifiedOnly(modified));
    element.appendChild(item);
    return item;
  }

  const all = button("All", false);
  const modified = button("Modified", true);
  function select(modifiedOnly) {
    all.classList.toggle("selected", !modifiedOnly);
    all.setAttribute("aria-pressed", String(!modifiedOnly));
    modified.classList.toggle("selected", modifiedOnly);
    modified.setAttribute("aria-pressed", String(modifiedOnly));
    onChange(modifiedOnly);
  }
  select(scopeContext.getModifiedOnly());
  return scopeContext.onDidChangeModifiedOnly(select);
};
