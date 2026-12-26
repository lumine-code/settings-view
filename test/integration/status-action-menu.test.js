const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const { Disposable } = require("lumine");

describe("settings-view status action menus", () => {
  let gear, updates;
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("settings-view");
    const SettingsIconStatusView = require("../../lib/settings-icon-status-view");
    const PackageUpdatesStatusView = require("../../lib/package-updates-status-view");
    const statusBar = { addRightTile: () => ({ destroy() {} }) };
    gear = new SettingsIconStatusView(statusBar);
    updates = new PackageUpdatesStatusView(statusBar, {
      getAvailableUpdates: () => [{ name: "test" }],
      onDidChangeAvailableUpdates: () => new Disposable(),
    });
    lumine.workspace.getElement().append(gear.element, updates.element);
  });
  afterEach(async () => {
    gear.destroy();
    updates.destroy();
    await lumine.packages.deactivatePackage("settings-view");
  });
  it("provides every settings panel and exposes the updates tile's primary action", (t) => {
    const gearMenu = lumine.contextMenu
      .templateForElement(gear.element)
      .filter((item) => item.command);
    assert.deepEqual(
      gearMenu.map((item) => item.command),
      [
        "settings-view:open",
        "settings-view:show-keybindings",
        "settings-view:install-packages-and-themes",
        "settings-view:check-updates",
        "settings-view:view-installed-packages",
        "settings-view:view-installed-themes",
      ],
    );
    const dispatch = t.mock.method(lumine.commands, "dispatch");
    for (const [element, command] of [
      [gear.element, "settings-view:open"],
      [updates.element, "settings-view:check-updates"],
    ]) {
      const [tooltip] = lumine.tooltips.findTooltips(element);
      assert.equal(tooltip.options.keyBindingCommand, command);
      assert.equal(tooltip.options.keyBindingExtra, undefined);
      assert.ok(tooltip.getTitle().includes("Click to open"));
    }
    assert.deepEqual(
      lumine.contextMenu.templateForElement(updates.element).map((item) => item.command),
      ["settings-view:check-updates"],
    );
    const open = t.mock.method(lumine.workspace, "open", async () => {});
    for (const element of [gear.element, updates.element])
      element.dispatchEvent(new MouseEvent("click", { button: 2 }));
    assert.equal(open.mock.callCount(), 0);
    assert.equal(dispatch.mock.callCount(), 0);
    gear.element.click();
    assert.ok(
      open.mock.calls.some((call) => isDeepStrictEqual(call.arguments, ["lumine://config"])),
    );
    updates.element.click();
    assert.deepEqual(
      dispatch.mock.calls.map((call) => call.arguments).map(([, command]) => command),
      [gearMenu[0].command, lumine.contextMenu.templateForElement(updates.element)[0].command],
    );
    assert.ok(
      open.mock.calls.some((call) => isDeepStrictEqual(call.arguments, ["lumine://config/update"])),
    );
    lumine.commands.dispatch(gear.element, gearMenu[4].command);
    assert.ok(
      open.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["lumine://config/packages"]),
      ),
    );
  });
});
