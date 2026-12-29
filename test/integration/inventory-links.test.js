const assert = require("node:assert/strict");
const { beforeEach, afterEach, describe, it } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

function directory(index, theme) {
  const name = "fixture-" + String(index).padStart(3, "0");
  return {
    name,
    dirname: name,
    path: path.join(__dirname, "inventory-fixtures", name),
    tier: "dev",
    isWinner: true,
    metadata: { name, version: "1.0.0", repository: "fixture/" + name, theme },
  };
}

describe("Installed package link badges", () => {
  let view, slots, targets, probes, sync, active, peak, hold;
  const cards = () => view.panelsByName.Packages.itemViews.getViews();

  beforeEach(async (t) => {
    const root = path.resolve(__dirname, "../..");
    const loaded = lumine.packages.getLoadedPackage("settings-view");
    if (loaded && path.resolve(loaded.path) !== root)
      await lumine.packages.unloadPackage("settings-view");
    await lumine.packages.activatePackage(root);
    globalThis.attachToDOM(lumine.workspace.getElement());
    view = await lumine.workspace.open("lumine://config/editor");
    await globalThis.conditionPromise(() => view.activePanel?.name === "Editor");
    slots = Array.from({ length: 44 }, (_, i) => directory(i));
    slots.push(directory(44, "ui"));
    probes = [];
    sync = [];
    active = peak = 0;
    hold = null;
    targets = new Map([[slots[0].path, "original checkout"]]);
    const manager = view.packageManager;
    t.mock.method(manager, "getOutdated", async () => []);
    t.mock.method(manager, "isPackageInstalled", () => true);
    t.mock.method(manager, "packageHasSettings", () => true);
    t.mock.method(manager, "getAvatarCache", () => ({ avatar() {} }));
    t.mock.method(lumine.packages, "loadAvailablePackageIndex", async () => ({ copies: slots }));
    const prefix = path.join(__dirname, "inventory-fixtures") + path.sep;
    const isSlot = (file) => typeof file === "string" && file.startsWith(prefix);
    const { lstat, realpath } = fs.promises;
    const { lstatSync } = fs;
    t.mock.method(fs.promises, "lstat", async (file, ...args) => {
      if (!isSlot(file)) return lstat(file, ...args);
      probes.push(file);
      peak = Math.max(peak, ++active);
      try {
        await hold;
        return { isSymbolicLink: () => targets.has(file) };
      } finally {
        active--;
      }
    });
    t.mock.method(fs.promises, "realpath", async (file, ...args) => {
      if (!isSlot(file)) return realpath(file, ...args);
      const target = targets.get(file);
      if (target === null) throw new Error("Broken symlink");
      return target;
    });
    t.mock.method(fs, "lstatSync", (file, ...args) => {
      if (!isSlot(file)) return lstatSync(file, ...args);
      sync.push(file);
      return { isSymbolicLink: () => false };
    });
  });

  afterEach(async () => {
    if (view && !view.destroyed) await view.destroy();
  });

  it("resolves links in bounded batches and publishes the correct badges on the first render", async () => {
    targets.set(slots[1].path, null);
    view.showPanel("Packages");
    const panel = view.panelsByName.Packages;
    await globalThis.conditionPromise(() => cards().length === 44);
    assert.ok(peak > 0 && peak <= 20, "maximum simultaneous directory checks " + peak);
    assert.deepEqual(
      probes,
      slots.slice(0, 44).map((slot) => slot.path),
    );
    assert.equal(sync.length, 0);
    const [first, second] = cards();
    assert.equal(first.badgeViews[0]?.badge.text, "original checkout");
    assert.equal(second.badgeViews.length, 0);
    targets.set(slots[0].path, "new checkout");
    await panel.loadPackages();
    assert.equal(cards()[0].badgeViews[0]?.badge.text, "new checkout");
    assert.ok(cards()[1] === second, "unchanged directory keeps its controls");
    assert.equal(sync.length, 0);
    cards()[0].refreshBadges();
    assert.deepEqual(sync, [slots[0].path]);
    assert.equal(cards()[0].badgeViews.length, 0);
  });

  it("stops a superseded scan after its outstanding batch and keeps the new list", async (t) => {
    const gate = Promise.withResolvers();
    hold = gate.promise;
    const requests = t.mock.method(view.packageManager, "getInstalled");
    view.showPanel("Packages");
    await globalThis.conditionPromise(() => probes.length === 20);
    const initial = requests.mock.calls[0].result;
    slots = [directory(123)];
    hold = null;
    try {
      await view.panelsByName.Packages.loadPackages();
    } finally {
      gate.resolve();
    }
    await assert.rejects(initial, { name: "AbortError" });
    assert.equal(probes.length, 21);
    assert.deepEqual(
      cards().map((card) => card.pack.name),
      ["fixture-123"],
    );
  });

  it("updates only the toggled package without checking its directory again", async (t) => {
    view.showPanel("Packages");
    await globalThis.conditionPromise(() => cards().length === 44);
    const [first, second] = cards();
    const update = t.mock.method(first, "updateDisabledState");
    const unrelated = t.mock.method(second, "updateDisabledState");
    sync.length = 0;
    lumine.config.set("core.disabledPackages", [first.pack.name]);
    assert.equal(update.mock.callCount(), 1);
    assert.equal(unrelated.mock.callCount(), 0);
    assert.equal(first.element.classList.contains("disabled"), true);
    assert.equal(sync.length, 0);
  });
});
