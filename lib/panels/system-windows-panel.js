const { WinShell } = require("lumine");
const etch = require("@lumine-code/etch");
const { dom } = etch;

module.exports = class WindowsIntegration {
  constructor() {
    this.changedOptions = new Set();
    etch.initialize(this);

    for (const [option, checkbox] of [
      [WinShell.fileHandler, this.refs.fileHandlerCheckbox],
      [WinShell.fileContextMenu, this.refs.fileContextMenuCheckbox],
      [WinShell.folderContextMenu, this.refs.folderContextMenuCheckbox],
    ]) {
      option.isRegistered((isRegistered) => {
        if (!this.destroyed && !this.changedOptions.has(option)) checkbox.checked = isRegistered;
      });
    }
  }

  destroy() {
    this.destroyed = true;
    return etch.destroy(this);
  }

  update() {}

  render() {
    return dom(
      "div",
      { className: "chapter" },
      dom(
        "h1",
        { className: "panel-title icon icon-device-desktop" },
        dom("span", null, "System Integration"),
      ),
      dom(
        "form",
        { className: "general-panel section" },
        dom(
          "div",
          { className: "settings-panel" },
          dom(
            "div",
            { className: "section-container" },
            dom(
              "div",
              { className: "text icon icon-question" },
              "These settings determine how Lumine integrates with your operating system.",
            ),
            dom(
              "div",
              { className: "section-body" },
              dom(
                "div",
                { className: "control-group" },
                dom(
                  "div",
                  { className: "controls" },
                  dom(
                    "div",
                    { className: "checkbox" },
                    dom("input", {
                      ref: "fileHandlerCheckbox",
                      id: "system.windows.file-handler",
                      attributes: { "aria-labelledby": "system.windows.file-handler-title" },
                      className: "input-checkbox",
                      type: "checkbox",
                      onclick: (e) => {
                        this.setRegistration(WinShell.fileHandler, e.target.checked);
                      },
                    }),
                    dom(
                      "div",
                      { className: "setting-title", id: "system.windows.file-handler-title" },
                      "Register as file handler",
                    ),
                    dom(
                      "div",
                      { className: "setting-description" },
                      "Show ",
                      WinShell.appName,
                      ' in the "Open with" application list for easy association with file types.',
                    ),
                  ),
                ),
              ),
              dom(
                "div",
                { className: "control-group" },
                dom(
                  "div",
                  { className: "controls" },
                  dom(
                    "div",
                    { className: "checkbox" },
                    dom("input", {
                      ref: "fileContextMenuCheckbox",
                      id: "system.windows.shell-menu-files",
                      attributes: { "aria-labelledby": "system.windows.shell-menu-files-title" },
                      className: "input-checkbox",
                      type: "checkbox",
                      onclick: (e) => {
                        this.setRegistration(WinShell.fileContextMenu, e.target.checked);
                      },
                    }),
                    dom(
                      "div",
                      { className: "setting-title", id: "system.windows.shell-menu-files-title" },
                      "Show in file context menus",
                    ),
                    dom(
                      "div",
                      { className: "setting-description" },
                      'Add "Open with ',
                      WinShell.appName,
                      '" to the File Explorer context menu for files.',
                    ),
                  ),
                ),
              ),
              dom(
                "div",
                { className: "control-group" },
                dom(
                  "div",
                  { className: "controls" },
                  dom(
                    "div",
                    { className: "checkbox" },
                    dom("input", {
                      ref: "folderContextMenuCheckbox",
                      id: "system.windows.shell-menu-folders",
                      attributes: { "aria-labelledby": "system.windows.shell-menu-folders-title" },
                      className: "input-checkbox",
                      type: "checkbox",
                      onclick: (e) => {
                        this.setRegistration(WinShell.folderContextMenu, e.target.checked);
                        this.setRegistration(
                          WinShell.folderBackgroundContextMenu,
                          e.target.checked,
                        );
                      },
                    }),
                    dom(
                      "div",
                      { className: "setting-title", id: "system.windows.shell-menu-folders-title" },
                      "Show in folder context menus",
                    ),
                    dom(
                      "div",
                      { className: "setting-description" },
                      'Add "Open with ',
                      WinShell.appName,
                      '" to the File Explorer context menu for folders.',
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  setRegistration(option, shouldBeRegistered) {
    if (this.destroyed) return;
    // The initial registry lookup can finish after the user made a choice.
    this.changedOptions.add(option);
    if (shouldBeRegistered) {
      return option.register(function () {});
    } else {
      return option.deregister(function () {});
    }
  }
};
