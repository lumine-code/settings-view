const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Package Detail README publication ownership", () => {
  let manager, settings, view, requests, PackageDetailView;
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => (resolve = done));
    return { promise, resolve };
  };
  beforeEach(async (t) => {
    for (const name of ["openPath", "openExternal", "openApplication", "showItemInFolder"])
      t.mock.method(lumine.shell, name, async () => {});
    t.mock.method(lumine.application, "openWindow", async () => {});
    const pack = await lumine.packages.activatePackage("settings-view");
    const path = require("node:path");
    const root = path.join(pack.path, "lib");
    PackageDetailView = require(path.join(root, "package-detail-view"));
    manager = new (require(path.join(root, "package-manager")))();
    requests = [];
    const getAvatarCacheResult = { avatar() {} };
    t.mock.method(manager, "getAvatarCache", () => getAvatarCacheResult);
    const getCatalogClientResult = {
      loadReadme: t.mock.fn(() => {
        const request = deferred();
        requests.push(request);
        return request.promise;
      }),
    };
    t.mock.method(manager, "getCatalogClient", () => getCatalogClientResult);
    settings = new (require(path.join(root, "settings-view")))();
    const metadata = {
      name: "owned-detail",
      repository: "audit/owned-detail",
      version: "1.0.0",
      originKey: "github:audit/owned-detail",
      resolvedSha: "old-owned-sha",
    };
    view = new PackageDetailView({ name: metadata.name, metadata }, settings, manager, {
      getSnippets: () => ({}),
    });
    globalThis.attachToDOM(view.element);
  });
  afterEach(async () => {
    for (const request of requests) request.resolve(null);
    await Promise.resolve();
    if (view?.refs) await view.destroy();
    await settings?.destroy();
    await lumine.packages.deactivatePackage("settings-view");
  });
  it("keeps the README for the newly selected actual ref when the older ref finishes late", async () => {
    assert.equal(requests.length, 1);
    view.applySelectedRef({ resolvedSha: "new-owned-sha", previewVersion: true });
    assert.equal(requests.length, 2);
    requests[1].resolve({ body: "# New README", source: "https://example.invalid/new" });
    await Promise.resolve();
    await Promise.resolve();
    requests[0].resolve({ body: "# Old README", source: "https://example.invalid/old" });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(view.pack.metadata.readme, "# New README");
    assert.equal(view.pack.metadata.readmeSource, "https://example.invalid/new");
  });
  it("does not create a new README view after the actual detail view is destroyed", async () => {
    assert.equal(requests.length, 1);
    const destruction = view.destroy();
    await destruction;
    requests[0].resolve({ body: "# Late README", source: "https://example.invalid/late" });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(view.readmeView, null);
    assert.equal(view.pack.metadata.readme, undefined);
  });
  it("handles a real manager install event once after an earlier reload", (t) => {
    const update = t.mock.method(view, "loadPackage");
    manager.emitter.emit("package-installed", { pack: view.pack });
    update.mock.resetCalls();
    manager.emitter.emit("package-installed", { pack: view.pack });
    assert.equal(update.mock.callCount(), 1);
  });
});
