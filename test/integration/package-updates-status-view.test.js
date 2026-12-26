const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const { Disposable } = require("lumine");
const PackageUpdatesStatusView = require("../../lib/package-updates-status-view");

describe("PackageUpdatesStatusView", function () {
  let updates;
  let changeHandler;
  let statusBar;
  let tile;
  let view;

  beforeEach(function (t) {
    updates = [];
    tile = { destroy: t.mock.fn() };
    statusBar = {
      addRightTile: t.mock.fn(() => tile),
    };
    const packageManager = {
      getAvailableUpdates: () => updates,
      onDidChangeAvailableUpdates(callback) {
        changeHandler = callback;
        return new Disposable(() => {
          changeHandler = null;
        });
      },
    };
    view = new PackageUpdatesStatusView(statusBar, packageManager);
    view.attach();
  });

  afterEach(function () {
    if (view) view.destroy();
  });

  it("attaches immediately to the left of the settings gear and stays hidden at zero", function () {
    assert.ok(
      ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
        statusBar.addRightTile.mock.calls,
        [{ item: view, priority: 111 }],
      ),
    );
    assert.ok(view.element.classList.contains("icon-squirrel"));
    assert.equal(view.element.style.display, "none");
  });

  it("shows the count and a singular or plural tooltip", function () {
    const [tooltip] = lumine.tooltips.findTooltips(view.element);
    assert.equal(tooltip.options.keyBindingCommand, "settings-view:check-updates");
    assert.equal(tooltip.options.keyBindingExtra, undefined);

    changeHandler([{ name: "one" }]);
    assert.equal(view.element.style.display, "");
    assert.equal(view.countElement.textContent, "1");
    assert.equal(tooltip.getTitle(), "1 package update available. Click to open Updates.");

    changeHandler([{ name: "one" }, { name: "two" }]);
    assert.equal(view.countElement.textContent, "2");
    assert.equal(tooltip.getTitle(), "2 package updates available. Click to open Updates.");
  });

  it("opens the Update panel when clicked", function (t) {
    const dispatch = t.mock.method(lumine.commands, "dispatch", () => {});
    changeHandler([{ name: "one" }]);

    view.element.click();

    assert.ok(
      ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
        dispatch.mock.calls,
        [lumine.workspace.getElement(), "settings-view:check-updates"],
      ),
    );
  });

  it("destroys its tile and update-state subscription", function () {
    view.destroy();

    assert.ok(tile.destroy.mock.callCount() > 0);
    assert.equal(changeHandler, null);
    view = null;
  });
});
