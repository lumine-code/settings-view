const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const SettingsIconStatusView = require("../../lib/settings-icon-status-view");

describe("SettingsIconStatusView", function () {
  let view;

  beforeEach((t) => {
    view = new SettingsIconStatusView({
      addRightTile: t.mock.fn(() => ({ destroy() {} })),
    });
  });

  afterEach(() => view.destroy());

  it("shows the primary action and its keyboard shortcut in the tooltip", function () {
    const [tooltip] = lumine.tooltips.findTooltips(view.element);

    assert.ok(tooltip.getTitle().includes("Click to open Settings."));
    assert.equal(tooltip.options.keyBindingCommand, "settings-view:open");
    assert.equal(tooltip.options.keyBindingExtra, undefined);
  });
});
