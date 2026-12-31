const etch = require("@lumine-code/etch");
const { dom } = etch;
const { formatPackageName } = require("lumine");
const InventoryPanel = require("./inventory-panel");
const notifyPackageError = require("../notify-error");
const { SelectBox } = require("../controls/select-box");
const { packagePanelKey } = require("../utils");

module.exports = class ThemesPanel extends InventoryPanel {
  constructor(settingsView, packageManager) {
    super(settingsView, packageManager, true);
    this.loadPackages();

    this.disposables.add(
      this.packageManager.on("theme-installed theme-uninstalled", () => {
        if (this.destroyed) return;
        clearTimeout(this.loadPackagesTimeout);
        this.loadPackagesTimeout = setTimeout(() => {
          this.loadPackagesTimeout = null;
          if (this.destroyed) return;
          this.populateThemeMenus();
          this.loadPackages();
        }, ThemesPanel.loadPackagesDelay());
      }),
    );

    this.disposables.add(lumine.themes.onDidChangeActiveThemes(() => this.updateActiveThemes()));
    for (const ref of [
      "lightUiThemeSettings",
      "lightSyntaxThemeSettings",
      "darkUiThemeSettings",
      "darkSyntaxThemeSettings",
    ]) {
      this.disposables.add(lumine.tooltips.add(this.refs[ref], { title: "Settings" }));
    }
    this.updateActiveThemes();
    this.disposables.add(
      lumine.config.onDidChange("theme.accentSource", () => this.updateThemeSelections()),
      lumine.config.onDidChange("theme.mode", () => this.updateThemeSelections()),
      lumine.config.onDidChange("theme.light", () => this.updateThemeSelections()),
      lumine.config.onDidChange("theme.dark", () => this.updateThemeSelections()),
    );
  }

  destroy() {
    clearTimeout(this.themeConfigTimeout);
    return super.destroy();
  }

  render() {
    return dom(
      "div",
      {
        className: "panels-item themes-panel",
        tabIndex: "-1",
        dataset: { scrollbarKind: "panel" },
      },
      dom(
        "section",
        { className: "chapter" },
        dom("h1", { className: "panel-title icon icon-paintcan" }, dom("span", null, "Themes")),
        dom(
          "div",
          { className: "section" },
          dom(
            "div",
            { className: "text native-key-bindings", tabIndex: "-1" },
            dom(
              "span",
              { className: "icon icon-question" },
              "You can also style Lumine by editing ",
            ),
            dom(
              "a",
              { className: "link", onclick: this.didClickOpenUserStyleSheet },
              "your stylesheet",
            ),
            ".",
          ),
          dom(
            "div",
            { className: "themes-picker" },
            dom(
              "div",
              {
                className: "themes-picker-item control-group",
                dataset: { settingKey: "theme.mode" },
              },
              dom(
                "div",
                { className: "setting-title" },
                "Theme Mode",
                dom(
                  "span",
                  { ref: "lightActiveBadge", className: "badge badge-flexible theme-active-badge" },
                  "Light active",
                ),
                dom(
                  "span",
                  { ref: "darkActiveBadge", className: "badge badge-flexible theme-active-badge" },
                  "Dark active",
                ),
              ),
              dom(SelectBox, {
                ref: "modeMenu",
                className: "form-control",
                ariaLabel: "Theme mode",
                onDidChange: this.didChangeModeMenu.bind(this),
                items: [
                  { value: "system", label: "Follow System" },
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                ],
              }),
            ),
            dom(
              "div",
              {
                className: "themes-picker-item control-group",
                dataset: { settingKey: "theme.accentSource" },
              },
              dom("div", { className: "setting-title" }, "Accent Source"),
              dom(SelectBox, {
                ref: "accentMenu",
                className: "form-control",
                ariaLabel: "Accent source",
                onDidChange: ({ value }) => lumine.config.set("theme.accentSource", value),
                items: [
                  { value: "theme", label: "Active Theme" },
                  { value: "system", label: "System" },
                ],
              }),
            ),
          ),
          this.renderPair("light", "Light"),
          this.renderPair("dark", "Dark"),
        ),
      ),
      dom(
        "section",
        { className: "chapter" },
        dom(
          "h2",
          { className: "panel-title icon icon-paintcan" },
          dom("span", null, "Installed Themes"),
        ),
        dom("div", { className: "section" }, this.renderInventory()),
      ),
    );
  }

  renderPair(mode, label) {
    return dom(
      "div",
      { className: "themes-picker", dataset: { settingKey: "theme." + mode } },
      ["UI", "Syntax"].map((type) => {
        const ref = mode + (type === "UI" ? "Ui" : type);
        const menu = ref + "Menu";
        const icon = mode + "-" + type.toLowerCase() + "-theme-settings";
        return dom(
          "div",
          { className: "themes-picker-item" },
          dom("div", { className: "setting-title" }, label + " " + type + " Theme"),
          dom(
            "div",
            { className: "select-container" },
            dom(SelectBox, {
              ref: menu,
              className: "form-control",
              ariaLabel: label + " " + type + " theme",
              onDidChange: this.didChangeThemeMenu.bind(this),
              items: [],
            }),
            dom("button", {
              ref: ref + "ThemeSettings",
              type: "button",
              className:
                "btn btn-default icon icon-gear active-theme-settings native-key-bindings " + icon,
              attributes: { "aria-label": label + " " + type + " theme settings" },
              onclick: this.didClickThemeSettings.bind(this, menu),
            }),
          ),
        );
      }),
    );
  }

  loadPackages() {
    if (this.destroyed) return;
    this.startLoading();
    const generation = (this.packageLoadGeneration = (this.packageLoadGeneration || 0) + 1);
    return this.packageManager
      .getInstalled()
      .then((packages) => {
        if (this.destroyed || generation !== this.packageLoadGeneration) return;
        this.publish(packages);
      })
      .catch((error) => {
        if (this.destroyed || generation !== this.packageLoadGeneration) return;
        this.stopLoading();
        notifyPackageError(this.packageManager, error, "Failed to load the installed themes.");
      });
  }

  // Repopulate the theme menus and reflect the configured selections.
  updateActiveThemes() {
    this.populateThemeMenus();
  }

  hasSettings(packageName) {
    return this.packageManager.packageHasSettings(packageName);
  }

  // Populate the theme menus from the loaded themes.
  populateThemeMenus() {
    const uiMenus = [this.refs.lightUiMenu, this.refs.darkUiMenu];
    const syntaxMenus = [this.refs.lightSyntaxMenu, this.refs.darkSyntaxMenu];
    const itemsByMenu = new Map(uiMenus.concat(syntaxMenus).map((menu) => [menu, []]));

    const availableThemes = lumine.themes
      .getLoadedThemes()
      .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (let { name, metadata } of availableThemes) {
      const menus =
        metadata.theme === "ui" ? uiMenus : metadata.theme === "syntax" ? syntaxMenus : [];
      for (const menu of menus) {
        itemsByMenu.get(menu).push(this.createThemeMenuItem(name));
      }
    }
    for (const [menu, items] of itemsByMenu) menu.setItems(items);

    this.updateThemeSelections();
  }

  // Reflect the mode and theme pair settings in the pickers.
  updateThemeSelections() {
    this.refs.accentMenu.value = lumine.config.get("theme.accentSource");
    this.refs.modeMenu.value = lumine.config.get("theme.mode");

    const lightPair = lumine.config.get("theme.light") || [];
    const darkPair = lumine.config.get("theme.dark") || [];
    this.refs.lightUiMenu.value = this.themeOfTypeFromPair(lightPair, "ui") || "";
    this.refs.lightSyntaxMenu.value = this.themeOfTypeFromPair(lightPair, "syntax") || "";
    this.refs.darkUiMenu.value = this.themeOfTypeFromPair(darkPair, "ui") || "";
    this.refs.darkSyntaxMenu.value = this.themeOfTypeFromPair(darkPair, "syntax") || "";

    const dark = lumine.themes.isDarkThemeMode();
    this.refs.lightActiveBadge.style.display = dark ? "none" : "";
    this.refs.darkActiveBadge.style.display = dark ? "" : "none";

    this.updateThemeSettingsButtons();
  }

  // Pick the theme of the given type ("ui" or "syntax") out of a pair array.
  themeOfTypeFromPair(pair, type) {
    for (const name of pair) {
      const pack = lumine.packages.getLoadedPackage(name);
      if (pack && pack.metadata && pack.metadata.theme === type) {
        return name;
      }
    }
    return type === "ui" ? pair[0] : pair[1];
  }

  updateThemeSettingsButtons() {
    const buttonsByMenu = [
      ["lightUiMenu", "lightUiThemeSettings"],
      ["lightSyntaxMenu", "lightSyntaxThemeSettings"],
      ["darkUiMenu", "darkUiThemeSettings"],
      ["darkSyntaxMenu", "darkSyntaxThemeSettings"],
    ];
    for (const [menuRef, buttonRef] of buttonsByMenu) {
      const themeName = this.refs[menuRef].value;
      this.refs[buttonRef].style.display = themeName && this.hasSettings(themeName) ? "" : "none";
    }
  }

  // Update the config with the selected theme pairs.
  updateThemeConfig() {
    const lightPair = [this.refs.lightUiMenu.value, this.refs.lightSyntaxMenu.value].filter(
      Boolean,
    );
    const darkPair = [this.refs.darkUiMenu.value, this.refs.darkSyntaxMenu.value].filter(Boolean);
    if (lightPair.length > 0) {
      lumine.config.set("theme.light", lightPair);
    }
    if (darkPair.length > 0) {
      lumine.config.set("theme.dark", darkPair);
    }
  }

  scheduleUpdateThemeConfig() {
    if (this.destroyed) return;
    clearTimeout(this.themeConfigTimeout);
    this.themeConfigTimeout = setTimeout(() => {
      this.themeConfigTimeout = null;
      if (!this.destroyed) this.updateThemeConfig();
    }, 100);
  }

  // Create a menu item for the given theme name.
  createThemeMenuItem(themeName) {
    const title = formatPackageName(themeName.replace(/-(ui|syntax)/g, "").replace(/-theme$/g, ""));
    return { value: themeName, label: title };
  }

  didClickOpenUserStyleSheet(e) {
    e.preventDefault();
    lumine.commands.dispatch(
      lumine.views.getView(lumine.workspace),
      "application:open-your-stylesheet",
    );
  }

  didChangeModeMenu() {
    lumine.config.set("theme.mode", this.refs.modeMenu.value);
  }

  didChangeThemeMenu() {
    this.updateThemeSettingsButtons();
    this.scheduleUpdateThemeConfig();
  }

  didClickThemeSettings(menuRef, event) {
    event.stopPropagation();
    const themeName = this.refs[menuRef].value;
    const pack = lumine.packages.getLoadedPackage(themeName);
    if (pack != null) {
      // Carry the directory the theme loaded from, so this opens the same panel
      // its card in the list opens.
      const available = lumine.packages.getAvailablePackage(themeName);
      const metadata = {
        ...pack.metadata,
        path: pack.path,
        packageKind: available && available.tier === "bundled" ? "builtin" : undefined,
      };
      this.settingsView.showPanel(packagePanelKey(metadata), {
        back: "Themes",
        pack: metadata,
      });
    }
  }
};
