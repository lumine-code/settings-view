const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const windowService = require("../../spec/helpers/window-service");
describe("Settings status service edge ownership", () => {
  let main, hub, bars, leases, connection, connections;
  beforeEach(async (t) => {
    for (const name of ["openPath", "openExternal", "openApplication", "showItemInFolder"])
      t.mock.method(lumine.shell, name, async () => {});
    t.mock.method(lumine.application, "openWindow", async () => {});
    await lumine.packages.activatePackage("status-bar");
    main = (await lumine.packages.activatePackage("settings-view")).mainModule;
    lumine.config.set("settings-view.showSettingsIconInStatusBar", true);
    const pack = lumine.packages.getActivePackage("status-bar");
    const Bar = require(require("node:path").join(pack.path, "lib", "status-bar-view"));
    bars = [new Bar(), new Bar()];
    for (const bar of bars) globalThis.attachToDOM(bar.element);
    leases = [];
    hub = new lumine.packages.serviceHub.constructor();
    connection = hub.consume("status-bar", "^2.0.0", (payload) => main.consumeStatusBar(payload));
    connections = [connection];
  });
  afterEach(async () => {
    for (const lease of leases) lease.dispose();
    for (const current of connections) current.dispose();
    await lumine.packages.deactivatePackage("settings-view");
    for (const bar of bars) bar.destroy();
    await lumine.packages.deactivatePackage("status-bar");
  });
  function provide(bar) {
    const lease = hub.provide("status-bar", "2.0.0", windowService(bar));
    leases.push(lease);
    return lease;
  }
  it("keeps its actual settings icon after one shared raw payload edge withdraws", () => {
    provide(bars[0]);
    connections.push(
      hub.consume("status-bar", "^2.0.0", (payload) => main.consumeStatusBar(payload)),
    );
    connection.dispose();
    assert.equal(bars[0].element.querySelectorAll(".settings-icon").length, 1);
    const manager = main.createSettingsView({}).packageManager;
    assert.ok(bars[0].element.querySelectorAll(".package-updates-status").length === 0);
    manager.setAvailableUpdateMap(new Map([["lumine-code/example", { name: "example" }]]));
    assert.equal(bars[0].element.querySelectorAll(".package-updates-status").length, 1);
  });

  it("creates the hidden update counter only when an update arrives and keeps its view after clearing", () => {
    provide(bars[0]);
    const manager = main.createSettingsView({}).packageManager;
    assert.equal(bars[0].element.querySelector(".package-updates-status"), null);
    manager.setAvailableUpdateMap(new Map([["lumine-code/example", { name: "example" }]]));
    const counter = bars[0].element.querySelector(".package-updates-status");
    assert.notEqual(counter, null);
    assert.equal(counter.style.display, "");
    manager.setAvailableUpdateMap(new Map());
    assert.equal(bars[0].element.querySelector(".package-updates-status"), counter);
    assert.equal(counter.style.display, "none");
  });

  it("does not create a late update counter after its status service withdraws", () => {
    const service = provide(bars[0]);
    const manager = main.createSettingsView({}).packageManager;
    service.dispose();
    manager.setAvailableUpdateMap(new Map([["lumine-code/example", { name: "example" }]]));
    assert.equal(bars[0].element.querySelector(".package-updates-status"), null);
  });
  it("restores the latest surviving actual bar in A-B-A edge order", () => {
    provide(bars[0]);
    provide(bars[1]);
    const newest = provide(bars[0]);
    newest.dispose();
    assert.equal(bars[1].element.querySelectorAll(".settings-icon").length, 1);
    assert.ok(bars[0].element.querySelectorAll(".settings-icon").length === 0);
  });
  it("keeps the new Package generation when an old manual lease withdraws", async () => {
    const oldLease = main.consumeStatusBar(windowService(bars[0]));
    await lumine.packages.deactivatePackage("settings-view");
    main = (await lumine.packages.activatePackage("settings-view")).mainModule;
    leases.push(main.consumeStatusBar(windowService(bars[0])));
    oldLease.dispose();
    assert.equal(bars[0].element.querySelectorAll(".settings-icon").length, 1);
  });
  it("publishes only the newest service if a real tile factory consumes another bar", (t) => {
    const allocate = bars[0].addRightTile.bind(bars[0]);
    t.mock.method(bars[0], "addRightTile", (options) => {
      const tile = allocate(options);
      provide(bars[1]);
      return tile;
    });
    provide(bars[0]);
    assert.ok(bars[0].element.querySelectorAll(".settings-icon").length === 0);
    assert.equal(bars[1].element.querySelectorAll(".settings-icon").length, 1);
  });
  it("destroys the returned real tile if its allocation retires Settings", (t) => {
    const allocate = bars[0].addRightTile.bind(bars[0]);
    let tile;
    t.mock.method(bars[0], "addRightTile", (options) => {
      tile = allocate(options);
      t.mock.method(tile, "destroy");
      main.deactivate();
      return tile;
    });
    provide(bars[0]);
    assert.ok(tile.destroy.mock.callCount() > 0);
    assert.ok(bars[0].element.querySelectorAll(".settings-icon").length === 0);
  });
});
