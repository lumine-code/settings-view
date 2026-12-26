const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("settings-view singleton pane operations", () => {
  let item;

  beforeEach(async () => {
    lumine.config.set("about.showOnStartup", false);
    await lumine.packages.activatePackage("settings-view");
    globalThis.attachToDOM(lumine.workspace.getElement());
    item = await lumine.workspace.open("lumine://config");
  });

  afterEach(async () => {
    const pane = lumine.workspace.paneForItem(item);
    if (pane) await pane.destroyItem(item, true);
    await lumine.packages.deactivatePackage("settings-view");
  });

  it("moves the exact singleton into a split and refuses copies without changing the layout", async () => {
    const sourcePane = lumine.workspace.paneForItem(item);
    const root = lumine.views.getView(item);
    const moved = await lumine.workspace.movePaneItem(item, { splitDirection: "right" });
    assert.equal(moved.item, item);
    assert.notEqual(moved.pane, sourcePane);
    assert.deepEqual(sourcePane.getItems(), []);
    assert.equal(sourcePane.isDestroyed(), false);
    assert.equal(lumine.views.getView(item), root);
    const panes = lumine.workspace.getCenter().getPanes();
    const activePane = lumine.workspace.getActivePane();
    assert.deepEqual(await lumine.workspace.copyPaneItem(item, { splitDirection: "down" }), null);
    assert.deepEqual(lumine.workspace.getCenter().getPanes(), panes);
    assert.equal(lumine.workspace.getActivePane(), activePane);
    assert.equal(lumine.workspace.paneForItem(item), moved.pane);
  });
});
