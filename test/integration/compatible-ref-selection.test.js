const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Package card compatibility after selecting a ref", () => {
  let card, manager, selecting;

  beforeEach(async (t) => {
    for (const method of ["openPath", "openExternal", "openApplication", "showItemInFolder"])
      t.mock.method(lumine.shell, method, async () => {});
    const openWindowResult = Promise.resolve();
    t.mock.method(lumine.application, "openWindow", () => openWindowResult);
    await lumine.packages.activatePackage("settings-view");
    const PackageManager = require("../../lib/catalog/package-manager");
    const PackageCard = require("../../lib/packages/package-card");
    manager = new PackageManager();
    const getAvatarCacheResult = {
      avatar: (_login, callback) => callback(null, null),
    };
    t.mock.method(manager, "getAvatarCache", () => getAvatarCacheResult);
    const client = manager.getCatalogClient();
    t.mock.method(client, "selectRef", async (pack, selector) => ({
      ...pack,
      selectedRef: selector,
      version: selector.value.slice(1),
      status: "ready",
      engines: { lumine: selector.value === "v2.0.0" ? ">=100.0.0" : "^1.0.0" },
    }));
    card = new PackageCard(
      {
        name: "owned-ref-compatibility",
        version: "2.0.0",
        repository: "https://github.com/lumine-code/owned-ref-compatibility",
        originKey: "github.com/lumine-code/owned-ref-compatibility",
        status: "ready",
        engines: { lumine: ">=100.0.0" },
        selectedRef: { type: "tag", value: "v2.0.0" },
        refs: {
          tags: [
            { name: "v2.0.0", sha: "2".repeat(40) },
            { name: "v1.0.0", sha: "1".repeat(40) },
          ],
        },
      },
      {},
      manager,
    );
    globalThis.attachToDOM(card.element);
    selecting = t.mock.method(card, "selectRef");
  });

  afterEach(async () => {
    await card?.destroy();
    manager.emitter.dispose();
  });

  async function choose(value) {
    card.refs.versionValue.setValue(`tag:${value}`, { emit: true });
    await selecting.mock.calls.at(-1).result;
  }

  it("offers Install after replacing an incompatible tag with a compatible tag", async () => {
    assert.equal(card.installBlocked, true);
    await choose("v1.0.0");
    assert.equal(card.pack.version, "1.0.0");
    assert.equal(
      manager.satisfiesVersion(
        manager.normalizeVersion(lumine.application.getVersion()),
        card.pack,
      ),
      true,
    );
    assert.equal(card.installBlocked, false);
    assert.equal(card.refs.installButton.classList.contains("disabled"), false);
  });

  it("recomputes compatibility through compatible, incompatible, then compatible tags", async () => {
    await choose("v1.0.0");
    await choose("v2.0.0");
    assert.equal(card.installBlocked, true);
    await choose("v1.0.0");
    assert.equal(card.installBlocked, false);
    assert.equal(card.refs.installButton.classList.contains("disabled"), false);
  });
});
