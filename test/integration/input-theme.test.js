const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("Settings input theme roles", () => {
  it("keeps install stripes stationary and reserves spinning for a visible version request", () => {
    const sheets = ["catalog-sources.css", "package-card.css"].map((file) =>
      lumine.themes.requireStylesheet(path.join(__dirname, "../../styles", file)),
    );
    const host = document.createElement("div");
    host.className = "settings-view";
    host.innerHTML = `
      <div class="catalog-source-actions">
        <button class="btn icon icon-sync is-checking">Fetch</button>
      </div>
      <div class="package-card">
        <span class="package-version-spinner hidden"></span>
        <div class="meta-controls">
          <button class="btn icon icon-cloud-download install-button is-installing" disabled>Install</button>
          <button class="btn icon icon-sync replace-button is-installing" disabled>Replace</button>
          <button class="btn icon icon-trashcan uninstall-button is-uninstalling" disabled>Uninstall</button>
        </div>
      </div>`;
    globalThis.attachToDOM(host);
    try {
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      for (const button of host.querySelectorAll("button")) {
        const style = getComputedStyle(button);
        assert.equal(style.animationName, "none");
        if (button.disabled) assert.match(style.backgroundImage, /linear-gradient/);
        const icon = getComputedStyle(button, "::before");
        assert.equal(icon.animationName, reduced ? "none" : "settings-view-pulse");
        assert.equal(icon.animationIterationCount, "1");
        button.classList.remove("is-checking", "is-installing", "is-uninstalling");
        assert.equal(getComputedStyle(button, "::before").animationName, "none");
      }
      const spinner = host.querySelector(".package-version-spinner");
      assert.equal(getComputedStyle(spinner).animationName, "none");
      spinner.classList.remove("hidden");
      assert.equal(
        getComputedStyle(spinner).animationName,
        reduced ? "none" : "settings-view-spin",
      );
      spinner.classList.add("hidden");
      assert.equal(getComputedStyle(spinner).animationName, "none");
    } finally {
      host.remove();
      for (const sheet of sheets) sheet.dispose();
    }
  });

  it("lets a theme paint unchecked, checked and mixed setting checkboxes", () => {
    const sheets = ["settings-view.css", "ui-contract.css"].map((file) =>
      lumine.themes.requireStylesheet(path.join(__dirname, "../../spec", "../styles", file)),
    );
    const host = document.createElement("div");
    host.className = "settings-view";
    host.style.cssText =
      "--use-custom-controls:true;--background-color-selected:rgb(210,220,230);--accent-indicator-color:rgb(30,90,180);--accent-indicator-text-color:rgb(255,255,255)";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "input-checkbox";
    host.appendChild(checkbox);
    globalThis.attachToDOM(host);
    try {
      for (const palette of [
        {
          name: "accent",
          off: "rgb(220, 225, 230)",
          on: "rgb(40, 100, 170)",
          mark: "rgb(245, 250, 255)",
        },
        {
          name: "neutral",
          off: "rgb(45, 50, 55)",
          on: "rgb(45, 50, 55)",
          mark: "rgb(215, 220, 225)",
        },
      ]) {
        // These ordinary theme selectors must not need Settings View's scope.
        const theme = lumine.styles.addStyleSheet(`
          .input-checkbox { background-color: ${palette.off}; transition: none; }
          .input-checkbox:checked, .input-checkbox:indeterminate { background-color: ${palette.on}; }
          .input-checkbox::before, .input-checkbox::after { background-color: ${palette.mark}; }
        `);
        try {
          for (const state of ["off", "on", "mixed"]) {
            checkbox.checked = state === "on";
            checkbox.indeterminate = state === "mixed";
            assert.equal(
              getComputedStyle(checkbox).backgroundColor,
              state === "off" ? palette.off : palette.on,
              `${palette.name} ${state} background`,
            );
            for (const pseudo of ["::before", "::after"]) {
              assert.equal(
                getComputedStyle(checkbox, pseudo).backgroundColor,
                palette.mark,
                `${palette.name} ${state} ${pseudo} mark`,
              );
            }
          }
        } finally {
          theme.dispose();
        }
      }
    } finally {
      host.remove();
      for (const sheet of sheets) sheet.dispose();
    }
  });

  it("preserves the intentional scope-resolution palette beside themed settings", () => {
    const sheets = ["settings-view.css", "ui-contract.css"].map((file) =>
      lumine.themes.requireStylesheet(path.join(__dirname, "../../spec", "../styles", file)),
    );
    const theme = lumine.styles.addStyleSheet(`
      .input-checkbox { background-color: rgb(45, 50, 55); transition: none; }
      .input-checkbox:checked { background-color: rgb(45, 50, 55); }
      .input-checkbox::before, .input-checkbox::after { background-color: rgb(215, 220, 225); }
    `);
    const host = document.createElement("div");
    host.className = "settings-view";
    host.style.cssText =
      "--use-custom-controls:true;--scope-resolution-grammar-color:rgb(40,120,80);--background-color-selected:rgb(220,225,230)";
    host.innerHTML =
      '<input class="input-checkbox scope-override-toggle scope-resolution-grammar" type="checkbox"><span></span>';
    globalThis.attachToDOM(host);
    try {
      const checkbox = host.querySelector("input");
      const probe = host.querySelector("span");
      probe.style.color =
        "color-mix(in srgb, var(--scope-resolution-grammar-color) 35%, var(--background-color-selected))";
      assert.equal(getComputedStyle(checkbox).backgroundColor, getComputedStyle(probe).color);
      checkbox.checked = true;
      assert.equal(getComputedStyle(checkbox).backgroundColor, "rgb(40, 120, 80)");
      probe.style.color =
        "lch(from var(--scope-resolution-grammar-color) calc((49.44 - l) * infinity) 0 0)";
      for (const pseudo of ["::before", "::after"]) {
        assert.equal(
          getComputedStyle(checkbox, pseudo).backgroundColor,
          getComputedStyle(probe).color,
        );
      }
    } finally {
      host.remove();
      theme.dispose();
      for (const sheet of sheets) sheet.dispose();
    }
  });

  it("preserves theme keyboard rings on enum, version and predefined-value buttons", () => {
    const theme = lumine.styles.addStyleSheet(
      ".select-box:focus-visible { outline: 2px solid rgb(10, 20, 30); box-shadow: 0 0 0 2px rgb(40, 50, 60); }",
    );
    const sheets = ["settings-view.css", "catalog-sources.css"].map((file) =>
      lumine.themes.requireStylesheet(path.join(__dirname, "../../spec", "../styles", file)),
    );
    const host = document.createElement("div");
    host.className = "settings-view";
    host.innerHTML =
      '<input type="text"><button class="select-box form-control">Enum</button><button class="select-box package-version-select">Version</button><button class="select-box predefined-values-editor-button">Value</button>';
    globalThis.attachToDOM(host);
    try {
      host.querySelector("input").focus();
      for (const button of host.querySelectorAll("button")) {
        button.focus();
        assert.equal(button.matches(":focus-visible"), true);
        const style = getComputedStyle(button);
        assert.equal(style.outlineStyle, "solid", button.textContent);
        assert.ok(style.boxShadow.includes("rgb(40, 50, 60)"), button.textContent);
      }
    } finally {
      host.remove();
      for (const sheet of sheets) sheet.dispose();
      theme.dispose();
    }
  });

  it("keeps input text opaque and uses the theme's selection colors", () => {
    const sheet = lumine.themes.requireStylesheet(
      path.join(__dirname, "../../spec", "../styles/settings-view.css"),
    );
    const host = document.createElement("div");
    host.className = "settings-view";
    host.style.cssText =
      "--input-selection-color: rgb(30,40,50); --input-selection-color-focus: rgb(60,70,80);";
    host.innerHTML =
      '<div class="section"><lumine-text-editor mini><div class="selection"><div class="region"></div></div></lumine-text-editor></div>';
    globalThis.attachToDOM(host);
    try {
      const input = host.querySelector("lumine-text-editor");
      const selection = host.querySelector(".region");
      assert.equal(getComputedStyle(input).opacity, "1");
      assert.equal(getComputedStyle(selection).backgroundColor, "rgb(30, 40, 50)");
      input.classList.add("is-focused");
      assert.equal(getComputedStyle(selection).backgroundColor, "rgb(60, 70, 80)");
    } finally {
      host.remove();
      sheet.dispose();
    }
  });
});
