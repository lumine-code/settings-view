const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("Settings View panel layout and scrolling", () => {
  let view;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    const packageRoot = path.resolve(__dirname, "../..");
    const loaded = lumine.packages.getLoadedPackage("settings-view");
    if (loaded && path.resolve(loaded.path) !== packageRoot)
      await lumine.packages.unloadPackage("settings-view");
    const pack = await lumine.packages.activatePackage(packageRoot);
    assert.equal(path.resolve(pack.path), packageRoot);
    view = await lumine.workspace.open("lumine://config/core");
    await conditionPromise(() => !!view.element.querySelector(".panels > .panels-item"));
  });

  afterEach(async () => {
    if (view && !view.destroyed) await view.destroy();
  });

  it("keeps one navigation row outside every scrolling panel", (t) => {
    lumine.config.set("settings-view.packageCatalogs", []);
    t.mock.method(view.packageManager, "getGitPackageUpdates", async () => []);
    for (const name of [
      "Core",
      "Editor",
      "Git",
      "Search",
      "Keybindings",
      "Packages",
      "Themes",
      "Install",
      "Update",
      "System",
    ]) {
      if (!view.getOrCreatePanel(name)) {
        assert.ok(name === "System");
        continue;
      }
      view.showPanel(name);
      const port = view.panelsByName[name].element;
      port.style.cssText = "flex: none; height: 240px; width: 440px;";
      const { navigation, panelTitle } = view.refs;
      assert.ok(panelTitle.textContent, name);
      assert.ok(!port.contains(navigation), name);
      assert.equal(
        !!navigation.querySelector(".settings-scope-tools"),
        ["Core", "Editor", "Git"].includes(name),
      );
      const initial = navigation.getBoundingClientRect();
      assert.ok(initial.height > 0, name);
      assert.equal(port.dataset.scrollbarZIndex, "101", name);
      const space = document.createElement("div");
      space.style.height = "600px";
      port.appendChild(space);
      const start = space.getBoundingClientRect().top;
      port.scrollTop = 48;
      const bounds = port.getBoundingClientRect();
      const header = navigation.getBoundingClientRect();
      assert.equal(header.top, initial.top, name);
      assert.ok(Math.abs(header.bottom - bounds.top) <= 1, name);
      assert.ok(Math.abs(space.getBoundingClientRect().top - start + 48) <= 1, name);
    }
  });

  it("hides only the category label and separator when a chapter fills a narrow header", () => {
    const { navigation, titleText, chapterName } = view.refs;
    const separator = chapterName.previousElementSibling;
    const shown = (element) => getComputedStyle(element).display !== "none";
    navigation.style.width = "480px";
    chapterName.textContent = "";
    assert.ok(shown(titleText));
    assert.ok(!shown(separator));

    chapterName.textContent = "Indentation";
    assert.ok(!shown(titleText));
    assert.ok(!shown(separator));
    assert.ok(shown(chapterName));
    navigation.style.width = "800px";
    assert.ok(shown(titleText));
    assert.ok(shown(separator));
    assert.ok(shown(chapterName));
  });

  it("shows each inline heading before adding it to the fixed header", async () => {
    view.showPanel("Editor");
    const port = view.panelsByName.Editor.element;
    port.style.cssText = "flex:none;height:240px;width:720px";
    const titles = Array.from(port.querySelectorAll(".settings-chapter > .panel-title"));
    assert.deepEqual(
      titles.map((t) => t.textContent),
      [
        "Font and Encoding",
        "Indentation",
        "Wrapping",
        "Invisibles",
        "Editing",
        "Scrolling",
        "Performance",
      ],
    );
    const { navigation, panelTitle, chapterName } = view.refs;
    const field = navigation.querySelector(".settings-scope-editor");
    assert.ok(field);
    assert.equal(panelTitle.textContent, "Editor");
    assert.equal(chapterName.querySelector("button"), null);
    assert.ok(titles[0].offsetHeight > 0);
    assert.equal(chapterName.textContent, "");
    const start = panelTitle.getBoundingClientRect();
    const top = port.getBoundingClientRect().top;
    const first = titles[0].getBoundingClientRect().bottom - top;
    const boundary = titles[1].getBoundingClientRect().bottom - top;
    port.scrollTop = first + 2;
    await conditionPromise(() => chapterName.textContent === "Font and Encoding");
    port.scrollTop = boundary - 18;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    assert.equal(chapterName.textContent, "Font and Encoding");
    assert.equal(panelTitle.getBoundingClientRect().top, start.top);
    assert.equal(getComputedStyle(titles[0]).position, "static");
    for (const element of [panelTitle, chapterName, titles[1], titles[1].firstElementChild]) {
      assert.equal(getComputedStyle(element).cursor, "default");
      assert.equal(getComputedStyle(element).userSelect, "none");
    }
    port.scrollTop = boundary + 10;
    await conditionPromise(() => chapterName.textContent === "Indentation");
    assert.equal(panelTitle.getBoundingClientRect().top, start.top);
    assert.equal(navigation.querySelector(".settings-scope-editor"), field);
    port.scrollTop = 0;
    await conditionPromise(() => !chapterName.textContent);
    navigation.querySelector(".settings-modified-filter").click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    for (const title of titles) {
      assert.equal(
        title.offsetHeight > 0,
        !!title.parentElement.querySelector(".scope-override-toggle:checked"),
      );
    }
    assert.equal(chapterName.textContent, "");
    navigation.querySelector(".settings-all-filter").click();
    assert.ok(titles[0].offsetHeight > 0);
  });

  it("keeps both keybinding actions on the right and returns them when leaving", () => {
    view.showPanel("Keybindings");
    const panel = view.panelsByName.Keybindings;
    const { heading, panelTitle } = view.refs;
    for (const button of [panel.refs.openKeymapButton, panel.refs.resolverButton]) {
      assert.ok(heading.contains(button));
      assert.ok(button.getBoundingClientRect().left >= panelTitle.getBoundingClientRect().right);
      assert.equal(button.getAttribute("aria-label"), button.textContent.trim());
    }
    view.showPanel("Editor");
    assert.ok(panel.element.contains(panel.refs.openKeymapButton));
    assert.equal(heading.querySelector(".keybindings-actions"), null);
    assert.ok(heading.querySelector(".settings-local-toggle"));
    view.showPanel("Keybindings");
    assert.ok(heading.contains(panel.refs.resolverButton));
    assert.equal(heading.querySelector(".settings-local-toggle"), null);
  });

  it("keeps the Packages title, filters and list aligned without secondary headings", async (t) => {
    t.mock.method(view.packageManager, "getOutdated", async () => []);
    t.mock.method(view.packageManager, "getInstalled", async () => ({
      user: [{ name: "settings-view", version: "1.0.0" }],
      core: [{ name: "status-bar", version: "1.0.0" }],
      dev: [],
    }));
    view.showPanel("Packages");
    const panel = view.panelsByName.Packages;
    await conditionPromise(() => panel.packages);
    const port = panel.element;
    port.style.cssText = "flex:none;height:240px;width:440px";
    const title = view.refs.heading;
    const bounds = port.getBoundingClientRect();
    const inset = parseFloat(getComputedStyle(title).paddingLeft);
    const filter = panel.refs.filterEditor.element;
    for (const button of panel.refs.sources.querySelectorAll(".btn")) {
      assert.equal(getComputedStyle(button).fontSize, getComputedStyle(filter).fontSize);
      assert.ok(
        Math.abs(button.getBoundingClientRect().height - filter.getBoundingClientRect().height) <=
          1,
      );
    }
    for (const element of [
      port.querySelector(".package-list-actions"),
      panel.refs.sources,
      panel.refs.cards.querySelector(".package-card"),
    ]) {
      const rect = element.getBoundingClientRect();
      assert.ok(Math.abs(rect.left - bounds.left - inset) <= 1);
      assert.ok(Math.abs(bounds.right - rect.right - inset) <= 1);
    }
    assert.equal(port.querySelector(".sub-section-heading"), null);
  });

  it("offers a flat menu and preserves old and new panel destinations", () => {
    const labels = Array.from(
      view.refs.panelMenu.querySelectorAll("li > a"),
      (link) => link.textContent,
    );
    const expected = ["General", "Editor", "Git"];
    if (view.panelCreateCallbacks.System) expected.push("System");
    assert.deepEqual(
      labels,
      expected.concat("Keybindings", "Packages", "Appearance", "Install", "Updates"),
    );
    const packages = view.refs.panelMenu.querySelector('li[name="Packages"]');
    assert.equal(getComputedStyle(packages).borderTopWidth, "0px");
    const { searchShortcut } = view.refs;
    const title = view.refs.panelTitle;
    const { navigation, sidebar } = view.refs;
    assert.ok(
      Math.abs(navigation.getBoundingClientRect().bottom - sidebar.getBoundingClientRect().top) <=
        1,
    );
    const active = view.refs.panelMenu.querySelector("li.active > a");
    assert.equal(getComputedStyle(active).cursor, "default");
    const iconColor = (element) => getComputedStyle(element, "::before").color;
    const neutral = iconColor(searchShortcut);
    assert.equal(iconColor(active), neutral);
    assert.equal(iconColor(title), neutral);
    for (const [uri, name] of [
      ["general", "Core"],
      ["core", "Core"],
      ["appearance", "Themes"],
      ["themes", "Themes"],
      ["git", "Git"],
    ]) {
      view.showPanelForURI("lumine://config/" + uri);
      assert.equal(view.activePanel.name, name);
      assert.equal(view.refs.panelMenu.querySelectorAll(".active").length, 1);
    }
    if (view.panelCreateCallbacks.System) {
      view.showPanelForURI("lumine://config/uri-handling");
      assert.equal(view.activePanel.name, "System");
    }
  });

  it("uses the link cursor for inline links and the default cursor for navigation", () => {
    view.showPanel("Themes");
    const panel = view.panelsByName.Themes.element;
    assert.equal(getComputedStyle(panel.querySelector("a.link")).cursor, "pointer");
    assert.equal(
      getComputedStyle(view.refs.panelMenu.querySelector("li.active > a")).cursor,
      "default",
    );
    assert.equal(getComputedStyle(view.refs.searchShortcut).cursor, "default");
  });

  it("keeps the shortcuts in one row and opens Search from the magnifying glass", () => {
    const { shortcuts, searchShortcut, panelMenu } = view.refs;
    const buttons = Array.from(shortcuts.querySelectorAll("button"));
    assert.equal(buttons.length, 4);
    for (const button of buttons) {
      assert.ok(button.getAttribute("aria-label"));
      assert.equal(getComputedStyle(button).cursor, "default");
      const [tooltip] = lumine.tooltips.findTooltips(button);
      assert.equal(tooltip.options.trigger, "hover");
      assert.ok(tooltip.options.delay.show > 0);
      assert.equal(tooltip.options.title, button.getAttribute("aria-label"));
      assert.equal(button.offsetTop, searchShortcut.offsetTop);
      assert.ok(button.offsetWidth > 0);
    }
    assert.equal(shortcuts.scrollWidth, shortcuts.clientWidth);
    searchShortcut.click();
    assert.equal(view.activePanel.name, "Search");
    assert.equal(searchShortcut.getAttribute("aria-current"), "page");
    assert.equal(panelMenu.querySelector(".active"), null);
    const search = view.panelsByName.Search;
    const space = document.createElement("div");
    space.style.height = "2000px";
    search.element.appendChild(space);
    search.element.scrollTop = 200;
    assert.ok(search.element.scrollTop > 0);
    panelMenu.querySelector('li[name="Core"] a').click();
    assert.equal(searchShortcut.hasAttribute("aria-current"), false);
    searchShortcut.click();
    assert.equal(search.element.scrollTop, 0);
    assert.ok(search.refs.searchEditor.element.contains(document.activeElement));
  });

  it("opens the config file, init script and config folder from the shortcuts", (t) => {
    const { shortcuts } = view.refs;
    const dispatch = t.mock.method(lumine.commands, "dispatch", () => {});
    const open = t.mock.method(lumine.application, "openWindow", () => {});
    shortcuts.querySelector(".icon-file-code").click();
    shortcuts.querySelector(".icon-terminal").click();
    shortcuts.querySelector(".icon-file-directory").click();
    assert.deepEqual(
      dispatch.mock.calls.map((call) => call.arguments[1]),
      ["application:open-your-config", "application:open-your-init-script"],
    );
    assert.deepEqual(open.mock.calls[0].arguments[0].pathsToOpen, [lumine.getConfigDirPath()]);
    assert.equal(view.activePanel.name, "Core");
  });

  it("follows Markdown headings in both directions without nesting the sidebar", async () => {
    const name = "package-with-docs";
    const readme = [
      "# Package-With-Docs",
      "## Installation",
      "### Using `npm`",
      "#### Options",
      "##### Advanced",
      "###### Flags",
      "### Manual",
      "## Usage",
      "#### Shortcuts",
    ].join("\n\n");
    const pack = {
      name,
      path: path.resolve(__dirname, "../../spec/fixtures", name),
      metadata: { name, version: "1.0.0", readme },
    };
    view.showPanel(name, { pack });
    const detail = view.panelsByName[name];
    const port = detail.element;
    port.style.cssText = "flex:none;height:120px;width:620px";
    const { chapterName, tableOfContents, navigation } = view.refs;
    navigation.style.width = "1300px";
    const headings = port.querySelectorAll(".package-readme :is(h1,h2,h3,h4,h5,h6)");
    const docs = port.querySelectorAll(".package-doc");
    assert.equal(headings.length, 9);
    assert.equal(docs.length, 2);
    const scrollPast = async (heading, expected, delta = 3) => {
      port.scrollTop +=
        heading.getBoundingClientRect().bottom - port.getBoundingClientRect().top + delta;
      await conditionPromise(
        () => (chapterName.getAttribute("aria-label") ?? chapterName.textContent) === expected,
      );
    };
    await scrollPast(headings[0], "README");
    await scrollPast(headings[1], "README › Installation");
    const sourceStyle = getComputedStyle(chapterName.firstElementChild);
    const headingStyle = getComputedStyle(chapterName.lastElementChild);
    assert.ok(parseFloat(headingStyle.fontSize) < parseFloat(sourceStyle.fontSize));
    assert.ok(Number(headingStyle.fontWeight) < Number(sourceStyle.fontWeight));
    await scrollPast(headings[2], "README › Installation › Using npm");
    await scrollPast(headings[5], "README › Installation › Using npm › Options › Advanced › Flags");
    assert.equal(tableOfContents.querySelector(".active").dataset.section, "readme");
    navigation.style.width = "560px";
    await conditionPromise(() => chapterName.classList.contains("is-shortened"));
    assert.equal(chapterName.lastElementChild.textContent, "Flags");
    assert.ok(!chapterName.lastElementChild.classList.contains("is-omitted"));
    navigation.style.width = "1300px";
    await conditionPromise(() => !chapterName.classList.contains("is-shortened"));
    assert.equal(chapterName.querySelector(".is-omitted"), null);
    await scrollPast(headings[6], "README › Installation › Manual");
    await scrollPast(headings[8], "README › Usage › Shortcuts");
    await scrollPast(headings[1], "README", -5);
    await scrollPast(docs[0].querySelector("h2"), "Documentation › a.provider › Contract");
    await scrollPast(docs[1].querySelector("h1"), "Documentation", -5);
    await scrollPast(docs[1].querySelector("h2"), "Documentation › b.provider › Contract");
    assert.equal(tableOfContents.querySelector(".active").dataset.section, "docs");
    assert.equal(tableOfContents.querySelector("li li"), null);
    assert.equal(tableOfContents.querySelectorAll("li").length, 3);
    pack.metadata.readme = "# New title\n\n## New chapter";
    detail.renderReadme();
    await scrollPast(port.querySelector(".package-readme h2"), "README › New title › New chapter");
    view.showPanel("Editor");
    assert.equal(chapterName.textContent, "");
  });

  it("returns from the package outline to the same filtered list", async (t) => {
    t.mock.method(view.packageManager, "getOutdated", async () => []);
    view.showPanel("Packages");
    const packages = view.panelsByName.Packages;
    await conditionPromise(() => packages.packages);
    const menuWidth = view.refs.sidebar.getBoundingClientRect().width;
    assert.ok(menuWidth > 0);
    assert.equal(view.refs.panelMenu.scrollWidth, view.refs.panelMenu.clientWidth);
    packages.refs.filterEditor.setText("settings");
    packages.selectSource("installed");
    view.showPanelForURI("lumine://config/packages/settings-view");
    const toc = view.refs.tableOfContents;
    assert.ok(view.refs.panelMenu.classList.contains("hidden"));
    assert.equal(view.refs.shortcuts.offsetHeight, 0);
    assert.equal(view.refs.sidebar.getBoundingClientRect().width, menuWidth);
    assert.equal(toc.scrollWidth, toc.clientWidth);
    assert.equal(toc.querySelector(".config-package-name").textContent, "settings-view");
    assert.equal(toc.querySelector("li").textContent, "Overview");
    assert.ok(toc.querySelector('[data-section="settings"]'));
    assert.equal(toc.querySelector("li li"), null);
    const sidebar = view.refs.sidebar.getBoundingClientRect();
    const back = view.refs.back.getBoundingClientRect();
    assert.ok(back.height > 0);
    assert.ok(Math.abs(back.width - sidebar.width / 2) <= 1);
    assert.ok(Math.abs(back.left + back.width / 2 - (sidebar.left + sidebar.width / 2)) <= 1);
    const arrow = view.refs.back.querySelector("svg").getBoundingClientRect();
    assert.ok(arrow.width > 0 && arrow.height > 0);
    assert.ok(Math.abs(arrow.left + arrow.width / 2 - (sidebar.left + sidebar.width / 2)) <= 1);
    assert.equal(getComputedStyle(view.refs.back).backgroundColor, "rgba(0, 0, 0, 0)");
    assert.equal(view.refs.back.textContent, "");
    assert.equal(view.refs.back.getAttribute("aria-label"), "Back to Packages");
    assert.equal(getComputedStyle(view.refs.back).borderLeftWidth, "0px");
    assert.equal(getComputedStyle(view.refs.back).cursor, "default");
    assert.equal(view.refs.panelTitle.textContent, "settings-view");
    toc.querySelector('[data-section="settings"] a').click();
    assert.equal(
      toc.querySelector('[data-section="settings"] a').getAttribute("aria-current"),
      "location",
    );
    assert.equal(view.refs.chapterName.textContent, "Overview");
    toc.querySelector('[data-section="overview"] a').click();
    assert.equal(view.refs.chapterName.textContent, "");
    view.refs.back.click();
    assert.equal(view.activePanel.name, "Packages");
    assert.equal(view.refs.sidebar.getBoundingClientRect().width, menuWidth);
    assert.equal(view.panelsByName.Packages, packages);
    assert.equal(packages.source, "installed");
    assert.equal(packages.refs.filterEditor.getText(), "settings");
    assert.equal(view.refs.panelMenu.classList.contains("hidden"), false);
    assert.ok(view.refs.shortcuts.offsetHeight > 0);
  });

  it("only reserves a gutter for panels with scope controls", (t) => {
    for (const name of ["Core", "System"]) {
      const panel = view.getOrCreatePanel(name);
      if (!panel) continue; // System integration depends on the platform.
      view.showPanel(name);
      const body = panel.element.querySelector(".section-body");
      const gutter =
        body.querySelector(".control-group").getBoundingClientRect().left -
        body.getBoundingClientRect().left;
      if (name === "Core") {
        assert.ok(gutter > 0);
      } else {
        assert.equal(gutter, 0, name);
      }
      if (panel.refs.shell) {
        const register = t.mock.method(panel.refs.shell, "setRegistration", () => {});
        for (const title of body.querySelectorAll(".setting-title")) title.click();
        assert.equal(register.mock.callCount(), 0);
      }
    }
  });

  it("keeps hover local to the rows and reserves scroll layers for settings forms", () => {
    for (const name of ["Core", "Editor", "Packages"]) {
      view.showPanel(name);
      const panel = view.panelsByName[name].element;
      assert.equal(panel.dataset.scrollHoverScope, "local");
      assert.equal(
        getComputedStyle(panel).willChange.includes("scroll-position"),
        name !== "Packages",
      );
    }
  });

  it("uses an opaque form background without doubling translucent theme colors", () => {
    for (const name of ["Core", "Editor"]) {
      view.showPanel(name);
      const port = view.panelsByName[name].element;
      const panel = port.parentElement;
      const property = "--level-2-color";
      const context = document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true });
      for (const [color, expected] of [
        ["#f3f5f7", [243, 245, 247, 255]],
        ["rgb(21 22 23)", [21, 22, 23, 255]],
        ["rgb(20 30 40 / 70%)", [0, 0, 0, 0]],
        ["transparent", [0, 0, 0, 0]],
      ]) {
        panel.style.setProperty(property, color);
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = getComputedStyle(port).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        assert.deepEqual([...context.getImageData(0, 0, 1, 1).data], expected, color);
      }
      panel.style.removeProperty(property);
    }
  });

  it("uses transient overlays without a separator or reserved gutter in the center", (t) => {
    assert.equal(view.element.dataset.scrollbarKind, "panel");
    const panels = view.element.querySelector(".panels > .panels-item");
    panels.style.height = "240px";
    panels.style.flex = "none";
    const controller = lumine.scrollbars.attach(panels);
    controller.write(controller.read());
    assert.equal(controller.geometry.layout, "overlay");
    assert.equal(controller.layer.classList.contains("is-document"), false);
    assert.equal(controller.layer.classList.contains("is-persistent"), false);
    assert.equal(getComputedStyle(controller.vertical.element).boxShadow, "none");
    assert.equal(panels.offsetWidth - panels.clientWidth, 0);
    const content = document.createElement("div");
    content.style.height = `${panels.clientHeight + 100}px`;
    const input = document.createElement("input");
    panels.append(content, input);
    try {
      controller.write(controller.read());
      assert.equal(controller.geometry.canScrollVertically, true);
      for (const element of [controller.owner, controller.layer]) {
        const matches = element.matches.bind(element);
        t.mock.method(element, "matches", (selector) =>
          selector === ":hover" ? false : matches(selector),
        );
      }
      controller.activity.clear();
      const before = panels.clientWidth;
      input.focus({ preventScroll: true });
      assert.equal(document.activeElement, input);
      controller.syncVisibility();
      assert.equal(controller.layer.classList.contains("is-revealed"), false);
      assert.equal(panels.clientWidth, before);
      assert.equal(lumine.scrollbars.reveal(panels), true);
      assert.equal(controller.layer.classList.contains("is-revealed"), true);
      assert.equal(panels.clientWidth, before);
      controller.activity.clear();
      assert.equal(document.activeElement, input);
      assert.equal(controller.layer.classList.contains("is-revealed"), false);
    } finally {
      input.remove();
      content.remove();
    }
  });
});
