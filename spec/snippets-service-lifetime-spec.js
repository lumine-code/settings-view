const path = require("node:path");
const { Disposable } = require("lumine");

const fixturePath = path.join(__dirname, "fixtures", "language-test");

function snippetService(prefix, ready = false) {
  const listeners = new Set();
  const snippet = {
    name: prefix,
    prefix,
    selector: ".source.fixture",
    body: `Body for ${prefix}`,
  };
  const service = {
    bundledSnippetsLoaded: () => ready,
    onDidLoadSnippets(callback) {
      listeners.add(callback);
      return new Disposable(() => listeners.delete(callback));
    },
    getUnparsedSnippets: jasmine.createSpy("getUnparsedSnippets").and.returnValue([
      {
        name: path.join(fixturePath, "snippets", "fixture.json"),
        properties: { snippets: { [prefix]: snippet } },
      },
    ]),
    getUserSnippetsPath: () => path.join(fixturePath, "snippets.json"),
  };

  return {
    service,
    listeners,
    finish() {
      ready = true;
      for (const listener of [...listeners]) listener();
    },
  };
}

describe("Settings Snippets service ownership", () => {
  let main, fixture, settings, detail, providers;

  beforeEach(async () => {
    jasmine.useRealClock();
    for (const name of ["openPath", "openExternal", "openApplication", "showItemInFolder"])
      spyOn(lumine.shell, name).and.resolveTo();
    spyOn(lumine.application, "openWindow").and.resolveTo();
    spyOn(lumine.notifications, "addWarning");
    providers = [];
    settings = null;
    detail = null;
    fixture = await lumine.packages.activatePackage(fixturePath);
    main = (await lumine.packages.activatePackage("settings-view")).mainModule;
  });

  afterEach(async () => {
    await settings?.destroy();
    for (const provider of providers) provider.dispose();
    await lumine.packages.deactivatePackage("settings-view");
  });

  function provide(fixture) {
    const registration = lumine.packages.serviceHub.provide("snippets", "1.0.0", fixture.service);
    providers.push(registration);
    return registration;
  }

  function openDetail() {
    settings = main.createSettingsView({});
    spyOn(settings.packageManager, "loadCompatiblePackageVersion").and.stub();
    spyOn(settings.packageManager, "getAvatarCache").and.returnValue({ avatar() {} });
    jasmine.attachToDOM(settings.element);
    settings.showPanel(fixture.name, { pack: fixture });
    detail = settings.getOrCreatePanel(fixture.name);
    expect(detail.element.querySelector(".package-snippets-table")).toExist();
  }

  function prefixes() {
    return Array.from(
      detail.element.querySelectorAll(".snippet-prefix"),
      (cell) => cell.textContent,
    );
  }

  it("observes readiness only while its package detail is open", async () => {
    const pending = snippetService("pending");
    provide(pending);

    expect(pending.listeners.size).toBe(0);
    expect(pending.service.getUnparsedSnippets).not.toHaveBeenCalled();
    openDetail();
    expect(prefixes()).toEqual([]);
    expect(pending.listeners.size).toBe(1);
    expect(pending.service.getUnparsedSnippets).not.toHaveBeenCalled();

    pending.finish();
    await Promise.resolve();

    expect(prefixes()).toEqual(["pending"]);
    expect(pending.listeners.size).toBe(0);
  });

  it("tracks providers joining, replacing and withdrawing while the detail stays open", async () => {
    openDetail();
    expect(prefixes()).toEqual([]);
    const fallback = provide(snippetService("fallback", true));
    await Promise.resolve();
    expect(prefixes()).toEqual(["fallback"]);

    const pending = snippetService("pending");
    const pendingRegistration = provide(pending);
    expect(prefixes()).toEqual([]);
    expect(pending.listeners.size).toBe(1);

    const latest = provide(snippetService("latest", true));
    await Promise.resolve();
    expect(prefixes()).toEqual(["latest"]);
    expect(pending.listeners.size).toBe(0);
    pending.finish();
    pendingRegistration.dispose();
    expect(pending.service.getUnparsedSnippets).not.toHaveBeenCalled();
    expect(prefixes()).toEqual(["latest"]);

    latest.dispose();
    await Promise.resolve();
    expect(prefixes()).toEqual(["fallback"]);
    fallback.dispose();
    expect(prefixes()).toEqual([]);
  });

  it("disposes readiness when Settings closes before snippets finish loading", async () => {
    const pending = snippetService("closed");
    provide(pending);
    openDetail();
    expect(pending.listeners.size).toBe(1);

    await settings.destroy();
    expect(pending.listeners.size).toBe(0);
    pending.finish();
    const next = snippetService("next", true);
    provide(next);
    await Promise.resolve();

    expect(pending.service.getUnparsedSnippets).not.toHaveBeenCalled();
    expect(next.service.getUnparsedSnippets).not.toHaveBeenCalled();
  });

  it("discards a queued render if its provider changes before rows are published", async () => {
    const pending = snippetService("expired");
    provide(pending);
    openDetail();
    pending.finish();
    provide(snippetService("replacement", true));
    await Promise.resolve();

    expect(pending.service.getUnparsedSnippets).not.toHaveBeenCalled();
    expect(prefixes()).toEqual(["replacement"]);
  });

  it("discards a queued render if Settings closes before rows are published", async () => {
    const pending = snippetService("expired");
    provide(pending);
    openDetail();
    pending.finish();
    await settings.destroy();

    expect(pending.listeners.size).toBe(0);
    expect(pending.service.getUnparsedSnippets).not.toHaveBeenCalled();
  });

  it("binds the reactivated Settings generation to the current provider", async () => {
    const old = snippetService("old");
    const oldRegistration = provide(old);
    openDetail();
    expect(old.listeners.size).toBe(1);

    await lumine.packages.deactivatePackage("settings-view");
    expect(old.listeners.size).toBe(0);
    const current = snippetService("current", true);
    provide(current);
    main = (await lumine.packages.activatePackage("settings-view")).mainModule;
    openDetail();
    old.finish();
    oldRegistration.dispose();
    await Promise.resolve();

    expect(old.service.getUnparsedSnippets).not.toHaveBeenCalled();
    expect(prefixes()).toEqual(["current"]);
  });

  it("releases tooltip registrations when rows refresh, change providers or close", async () => {
    provide(snippetService("original", true));
    openDetail();
    await Promise.resolve();
    const button = () => detail.element.querySelector(".snippet-view-btn");
    const first = button();
    first.click();
    await conditionPromise(
      () => document.querySelector(".snippet-body-tooltip"),
      "the first snippet tooltip",
    );

    detail.element.querySelector("#toggleSnippets").click();
    const refreshed = button();
    expect(refreshed).not.toBe(first);
    expect(lumine.tooltips.findTooltips(first)).toEqual([]);
    expect(document.querySelector(".snippet-body-tooltip")).not.toExist();

    provide(snippetService("replacement", true));
    await Promise.resolve();
    const replacement = button();
    expect(lumine.tooltips.findTooltips(refreshed)).toEqual([]);
    expect(lumine.tooltips.findTooltips(replacement).length).toBe(1);

    await settings.destroy();
    expect(lumine.tooltips.findTooltips(replacement)).toEqual([]);
  });
});
