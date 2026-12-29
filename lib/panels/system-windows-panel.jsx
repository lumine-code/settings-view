/** @jsx etch.dom */
const { WinShell } = require("lumine");
const etch = require("@lumine-code/etch");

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
    return (
      <div className="chapter">
        <h1 className="panel-title icon icon-device-desktop">
          <span>System Integration</span>
        </h1>
        <form className="general-panel section">
          <div className="settings-panel">
            <div className="section-container">
              <div className="text icon icon-question">
                These settings determine how Lumine integrates with your operating system.
              </div>
              <div className="section-body">
                <div className="control-group">
                  <div className="controls">
                    <div className="checkbox">
                      <input
                        ref="fileHandlerCheckbox"
                        id="system.windows.file-handler"
                        attributes={{ "aria-labelledby": "system.windows.file-handler-title" }}
                        className="input-checkbox"
                        type="checkbox"
                        onclick={(e) => {
                          this.setRegistration(WinShell.fileHandler, e.target.checked);
                        }}
                      />
                      <div className="setting-title" id="system.windows.file-handler-title">
                        Register as file handler
                      </div>
                      <div className="setting-description">
                        Show {WinShell.appName} in the "Open with" application list for easy
                        association with file types.
                      </div>
                    </div>
                  </div>
                </div>
                <div className="control-group">
                  <div className="controls">
                    <div className="checkbox">
                      <input
                        ref="fileContextMenuCheckbox"
                        id="system.windows.shell-menu-files"
                        attributes={{ "aria-labelledby": "system.windows.shell-menu-files-title" }}
                        className="input-checkbox"
                        type="checkbox"
                        onclick={(e) => {
                          this.setRegistration(WinShell.fileContextMenu, e.target.checked);
                        }}
                      />
                      <div className="setting-title" id="system.windows.shell-menu-files-title">
                        Show in file context menus
                      </div>
                      <div className="setting-description">
                        Add "Open with {WinShell.appName}" to the File Explorer context menu for
                        files.
                      </div>
                    </div>
                  </div>
                </div>
                <div className="control-group">
                  <div className="controls">
                    <div className="checkbox">
                      <input
                        ref="folderContextMenuCheckbox"
                        id="system.windows.shell-menu-folders"
                        attributes={{
                          "aria-labelledby": "system.windows.shell-menu-folders-title",
                        }}
                        className="input-checkbox"
                        type="checkbox"
                        onclick={(e) => {
                          this.setRegistration(WinShell.folderContextMenu, e.target.checked);
                          this.setRegistration(
                            WinShell.folderBackgroundContextMenu,
                            e.target.checked,
                          );
                        }}
                      />
                      <div className="setting-title" id="system.windows.shell-menu-folders-title">
                        Show in folder context menus
                      </div>
                      <div className="setting-description">
                        Add "Open with {WinShell.appName}" to the File Explorer context menu for
                        folders.
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </form>
      </div>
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
