const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("settings-view native opening", () => {
  let main, pack;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    if (lumine.packages.isPackageLoaded("settings-view")) {
      await lumine.packages.unloadPackage("settings-view");
    }
    pack = await lumine.packages.activatePackage("settings-view");
    main = pack.mainModule;
  });

  afterEach(async () => {
    await lumine.packages.unloadPackage("settings-view");
  });

  async function holdImport(t) {
    const runtime = await main.importSettingsRuntime();
    let release;
    const importSettingsRuntimeResult = new Promise(
      (resolve) => (release = () => resolve(runtime)),
    );
    t.mock.method(main, "importSettingsRuntime", () => importSettingsRuntimeResult);
    return release;
  }

  it("retains its synchronous view factory for restoration", (t) => {
    t.mock.method(main, "importSettingsRuntime");
    const view = main.createSettingsView({ uri: "lumine://config" });
    assert.equal(typeof view.showPanelForURI, "function");
    assert.equal(view.then, undefined);
    assert.equal(main.importSettingsRuntime.mock.callCount(), 0);
  });

  it("uses native loading for ordinary URI opens and shares the current constructor", async (t) => {
    t.mock.method(main, "importSettingsRuntime");
    const view = await lumine.workspace.open("lumine://config/core");
    const SettingsView = require(path.join(pack.path, "lib/settings-view.jsx"));
    assert.equal(view instanceof SettingsView, true);
    assert.equal(main.importSettingsRuntime.mock.callCount(), 1);
  });

  it("shares one import and one view for concurrent settings URIs", async (t) => {
    const release = await holdImport(t);
    const first = main.openSettingsView("lumine://config/core");
    const second = main.openSettingsView("lumine://config/editor");
    t.mock.method(main, "createSettingsView");
    release();
    const [core, editor] = await Promise.all([first, second]);
    assert.equal(core, editor);
    assert.equal(main.createSettingsView.mock.callCount(), 1);
    assert.equal(main.importSettingsRuntime.mock.callCount(), 1);
  });

  it("does not create a view for an opening aborted while modules load", async (t) => {
    const release = await holdImport(t);
    const controller = new AbortController();
    t.mock.method(main, "createSettingsView");
    const pending = main.openSettingsView("lumine://config/core", { signal: controller.signal });
    controller.abort();
    release();
    assert.equal(await pending, undefined);
    assert.equal(main.createSettingsView.mock.callCount(), 0);
  });

  it("does not create an old view after unloading and activating another generation", async (t) => {
    const release = await holdImport(t);
    const retired = main;
    t.mock.method(retired, "createSettingsView");
    const pending = main.openSettingsView("lumine://config/core");
    await lumine.packages.unloadPackage("settings-view");
    pack = await lumine.packages.activatePackage("settings-view");
    main = pack.mainModule;
    release();
    assert.equal(await pending, undefined);
    assert.equal(retired.createSettingsView.mock.callCount(), 0);
    const view = await main.openSettingsView("lumine://config/editor");
    const SettingsView = require(path.join(pack.path, "lib/settings-view.jsx"));
    assert.equal(view instanceof SettingsView, true);
  });

  it("retries failed native loading on the next settings opening", async (t) => {
    const originalImportSettingsRuntime = main.importSettingsRuntime;
    const importSettingsRuntimeFailure = new Error("Held settings import failed");
    t.mock.method(main, "importSettingsRuntime", () =>
      Promise.reject(importSettingsRuntimeFailure),
    );
    await assert.rejects(
      main.openSettingsView("lumine://config/core"),
      (error) => error instanceof Error && error.message === "Held settings import failed",
    );
    main.importSettingsRuntime.mock.mockImplementation(originalImportSettingsRuntime);
    const view = await main.openSettingsView("lumine://config/core");
    assert.equal(typeof view.showPanelForURI, "function");
    assert.equal(main.importSettingsRuntime.mock.callCount(), 2);
  });
});
