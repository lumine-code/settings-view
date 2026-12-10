const path = require("node:path");
const UpdatesPanel = require("../lib/updates-panel");
const PackageManager = require("../lib/package-manager");
const SettingsView = require("../lib/settings-view");

describe("UpdatesPanel", () => {
  let panel = null;
  let packageManager = null;

  beforeEach(() => {
    packageManager = new PackageManager();
  });

  afterEach(() => {
    if (panel) panel.destroy();
  });

  it("lists the installed packages that have a newer version", async () => {
    const getUpdates = spyOn(packageManager, "getGitPackageUpdates").and.returnValue(
      Promise.resolve([
        { name: "updatable", repository: "owner/updatable", latestSha: "a".repeat(40) },
      ]),
    );

    panel = new UpdatesPanel(new SettingsView(), packageManager);

    await panel.loadPromise;
    // Updates come from the install receipts, not the catalog.
    expect(getUpdates).toHaveBeenCalled();
    expect(panel.packageCards.map((card) => card.pack.name)).toEqual(["updatable"]);
    expect(panel.refs.updateCount.textContent).toBe("1");
  });

  it("reports when everything is up to date", async () => {
    spyOn(packageManager, "getGitPackageUpdates").and.returnValue(Promise.resolve([]));

    panel = new UpdatesPanel(new SettingsView(), packageManager);

    await panel.loadPromise;
    expect(panel.packageCards.length).toBe(0);
    expect(panel.refs.updateCount.textContent).toBe("0");
    expect(panel.refs.statusMessage.textContent).toContain("up to date");
  });

  it("observes the shared update state after its initial direct check", async () => {
    spyOn(packageManager, "getGitPackageUpdates").and.returnValue(Promise.resolve([]));
    panel = new UpdatesPanel(new SettingsView(), packageManager);
    await panel.loadPromise;

    packageManager.replaceAvailableUpdates([
      {
        name: "new-update",
        repository: "owner/new-update",
        latestSha: "b".repeat(40),
      },
    ]);
    expect(panel.packageCards.map((card) => card.pack.name)).toEqual(["new-update"]);
    expect(panel.refs.updateCount.textContent).toBe("1");

    packageManager.replaceAvailableUpdates([]);
    expect(panel.packageCards).toEqual([]);
    expect(panel.refs.updateCount.textContent).toBe("0");
  });
});

describe("Settings Updates panel ownership", () => {
  it("publishes a pending Git check to the replacement Settings tab", async () => {
    jasmine.attachToDOM(lumine.workspace.getElement());
    const pack = await lumine.packages.activatePackage("settings-view");
    const Manager = require(path.join(pack.path, "lib", "package-manager"));
    const name = "updates-owner-fixture";
    const latestSha = "b".repeat(40);
    const installed = {
      name,
      version: "1.0.0",
      repository: `fixture/${name}`,
      apmInstallSource: {
        type: "git",
        source: `fixture/${name}`,
        sha: "a".repeat(40),
        updatePolicy: "default-branch",
      },
    };
    spyOn(Manager.prototype, "getLocalPackages").and.returnValue({
      core: [],
      dev: [],
      user: [],
      git: [installed],
    });
    spyOn(Manager.prototype, "inspectPackageUpdate").and.resolveTo({ name });
    spyOn(Manager.prototype, "getAvatarCache").and.returnValue({ avatar() {} });
    const gitCheck = Promise.withResolvers();
    const firstCheck = Promise.withResolvers();
    const secondCheck = Promise.withResolvers();
    const pendingChecks = [firstCheck, secondCheck];
    const run = spyOn(Manager.prototype, "runProcess").and.callFake(() => {
      pendingChecks.shift()?.resolve();
      return gitCheck.promise;
    });
    const uri = "lumine://config/update";
    let retired, current, observation;
    const release = () => gitCheck.resolve({ stdout: `${latestSha}\tHEAD\n` });

    try {
      const originalView = await lumine.workspace.open(uri);
      await firstCheck.promise;
      retired = originalView.panelsByName.Update;
      expect(run).toHaveBeenCalledTimes(1);
      const updates = [];
      observation = originalView.packageManager.onDidChangeAvailableUpdates((packs) =>
        updates.push(packs.map(({ latestSha }) => latestSha)),
      );
      const pane = lumine.workspace.paneForItem(originalView);
      expect(await pane.destroyItem(originalView, true)).toBeTrue();
      expect(originalView.destroyed).toBeTrue();

      const currentView = await lumine.workspace.open(uri);
      await secondCheck.promise;
      current = currentView.panelsByName.Update;
      expect(currentView).not.toBe(originalView);
      expect(currentView.packageManager).toBe(originalView.packageManager);
      expect(run).toHaveBeenCalledTimes(2);

      release();
      await Promise.all([retired.loadPromise, current.loadPromise]);

      expect(retired.packageCards.length).toBe(0);
      expect(retired.refs.updatesContainer.childElementCount).toBe(0);
      expect(current.packageCards.map(({ pack }) => pack.name)).toEqual([name]);
      expect(current.refs.updateCount.textContent).toBe("1");
      expect(updates).toEqual([[latestSha]]);
    } finally {
      release();
      await Promise.allSettled([retired?.loadPromise, current?.loadPromise]);
      observation?.dispose();
      retired?.clearCards();
      await lumine.packages.deactivatePackage("settings-view");
    }
  });
});
