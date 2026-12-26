const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { Disposable } = require("lumine");

const fixturePath = path.join(__dirname, "../../spec/fixtures", "language-test");

function snippetService(t, prefix, ready = false) {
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
    getUnparsedSnippets: t.mock.fn(() => [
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

  beforeEach(async (t) => {
    for (const name of ["openPath", "openExternal", "openApplication", "showItemInFolder"])
      t.mock.method(lumine.shell, name, async () => {});
    t.mock.method(lumine.application, "openWindow", async () => {});
    t.mock.method(lumine.notifications, "addWarning", () => {});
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

  function openDetail(t) {
    settings = main.createSettingsView({});
    t.mock.method(settings.packageManager, "loadCompatiblePackageVersion", () => {});
    const getAvatarCacheResult = { avatar() {} };
    t.mock.method(settings.packageManager, "getAvatarCache", () => getAvatarCacheResult);
    globalThis.attachToDOM(settings.element);
    settings.showPanel(fixture.name, { pack: fixture });
    detail = settings.getOrCreatePanel(fixture.name);
    assert.ok(detail.element.querySelector(".package-snippets-table") instanceof HTMLElement);
  }

  function prefixes() {
    return Array.from(
      detail.element.querySelectorAll(".snippet-prefix"),
      (cell) => cell.textContent,
    );
  }

  it("keeps prototype-like prefixes and the first non-null entry from the exact package", async (t) => {
    const catalog = snippetService(t, "unused", true);
    const row = (prefix) => ({ prefix, name: prefix, body: "body", selector: ".source.fixture" });
    const record = (directory, snippets) => ({
      name: path.join(directory, "snippets", "main.json"),
      properties: { snippets },
    });
    catalog.service.getUnparsedSnippets.mock.mockImplementation(() => [
      record(fixturePath + "-extra", { constructor: row("wrong-package") }),
      record(fixturePath, { constructor: null, toString: row("toString") }),
      record(fixturePath, {
        constructor: row("constructor"),
        toString: row("duplicate"),
        ["__proto__"]: row("__proto__"),
      }),
    ]);
    provide(catalog);
    openDetail(t);
    await Promise.resolve();
    assert.deepEqual(prefixes().sort(), ["__proto__", "constructor", "toString"]);
  });

  it("only keeps a tooltip on the most recently viewed snippet", async (t) => {
    const catalog = snippetService(t, "multiple", true);
    const snippet = (prefix) => ({ prefix, name: prefix, body: "Body " + prefix });
    catalog.service.getUnparsedSnippets.mock.mockImplementation(() => [
      {
        name: path.join(fixturePath, "snippets", "multiple.json"),
        properties: { snippets: { a: snippet("a"), b: snippet("b") } },
      },
    ]);
    provide(catalog);
    openDetail(t);
    await Promise.resolve();
    const [first, second] = detail.element.querySelectorAll(".snippet-view-btn");
    first.click();
    second.click();
    assert.deepEqual(lumine.tooltips.findTooltips(first), []);
    assert.equal(lumine.tooltips.findTooltips(second).length, 1);
    assert.equal(document.querySelector(".snippet-body-tooltip").textContent, "Body b");
    second.click();
    assert.equal(document.querySelector(".snippet-body-tooltip.in"), null);
    assert.equal(lumine.tooltips.findTooltips(second).length, 1);
  });

  it("observes readiness only while its package detail is open", async (t) => {
    const pending = snippetService(t, "pending");
    provide(pending);

    assert.equal(pending.listeners.size, 0);
    assert.equal(pending.service.getUnparsedSnippets.mock.callCount(), 0);
    openDetail(t);
    assert.deepEqual(prefixes(), []);
    assert.equal(pending.listeners.size, 1);
    assert.equal(pending.service.getUnparsedSnippets.mock.callCount(), 0);

    pending.finish();
    await Promise.resolve();

    assert.deepEqual(prefixes(), ["pending"]);
    assert.equal(pending.listeners.size, 0);
  });

  it("tracks providers joining, replacing and withdrawing while the detail stays open", async (t) => {
    openDetail(t);
    assert.deepEqual(prefixes(), []);
    const fallback = provide(snippetService(t, "fallback", true));
    await Promise.resolve();
    assert.deepEqual(prefixes(), ["fallback"]);

    const pending = snippetService(t, "pending");
    const pendingRegistration = provide(pending);
    assert.deepEqual(prefixes(), []);
    assert.equal(pending.listeners.size, 1);

    const latest = provide(snippetService(t, "latest", true));
    await Promise.resolve();
    assert.deepEqual(prefixes(), ["latest"]);
    assert.equal(pending.listeners.size, 0);
    pending.finish();
    pendingRegistration.dispose();
    assert.equal(pending.service.getUnparsedSnippets.mock.callCount(), 0);
    assert.deepEqual(prefixes(), ["latest"]);

    latest.dispose();
    await Promise.resolve();
    assert.deepEqual(prefixes(), ["fallback"]);
    fallback.dispose();
    assert.deepEqual(prefixes(), []);
  });

  it("disposes readiness when Settings closes before snippets finish loading", async (t) => {
    const pending = snippetService(t, "closed");
    provide(pending);
    openDetail(t);
    assert.equal(pending.listeners.size, 1);

    await settings.destroy();
    assert.equal(pending.listeners.size, 0);
    pending.finish();
    const next = snippetService(t, "next", true);
    provide(next);
    await Promise.resolve();

    assert.equal(pending.service.getUnparsedSnippets.mock.callCount(), 0);
    assert.equal(next.service.getUnparsedSnippets.mock.callCount(), 0);
  });

  it("discards a queued render if its provider changes before rows are published", async (t) => {
    const pending = snippetService(t, "expired");
    provide(pending);
    openDetail(t);
    pending.finish();
    provide(snippetService(t, "replacement", true));
    await Promise.resolve();

    assert.equal(pending.service.getUnparsedSnippets.mock.callCount(), 0);
    assert.deepEqual(prefixes(), ["replacement"]);
  });

  it("discards a queued render if Settings closes before rows are published", async (t) => {
    const pending = snippetService(t, "expired");
    provide(pending);
    openDetail(t);
    pending.finish();
    await settings.destroy();

    assert.equal(pending.listeners.size, 0);
    assert.equal(pending.service.getUnparsedSnippets.mock.callCount(), 0);
  });

  it("binds the reactivated Settings generation to the current provider", async (t) => {
    const old = snippetService(t, "old");
    const oldRegistration = provide(old);
    openDetail(t);
    assert.equal(old.listeners.size, 1);

    await lumine.packages.deactivatePackage("settings-view");
    assert.equal(old.listeners.size, 0);
    const current = snippetService(t, "current", true);
    provide(current);
    main = (await lumine.packages.activatePackage("settings-view")).mainModule;
    openDetail(t);
    old.finish();
    oldRegistration.dispose();
    await Promise.resolve();

    assert.equal(old.service.getUnparsedSnippets.mock.callCount(), 0);
    assert.deepEqual(prefixes(), ["current"]);
  });

  it("registers on first click and retires old actions on refresh, replacement and close", async (t) => {
    const write = t.mock.method(lumine.clipboard, "write", () => {});
    provide(snippetService(t, "original", true));
    openDetail(t);
    await Promise.resolve();
    const button = () => detail.element.querySelector(".snippet-view-btn");
    const copy = () => detail.element.querySelector(".snippet-copy-btn");
    const first = button();
    const firstCopy = copy();
    assert.deepEqual(lumine.tooltips.findTooltips(first), []);
    first.click();
    assert.equal(lumine.tooltips.findTooltips(first).length, 1);
    await conditionPromise(
      () => document.querySelector(".snippet-body-tooltip"),
      "the first snippet tooltip",
    );

    detail.element.querySelector("#toggleSnippets").click();
    const refreshed = button();
    assert.notEqual(refreshed, first);
    assert.deepEqual(lumine.tooltips.findTooltips(first), []);
    assert.ok(!(document.querySelector(".snippet-body-tooltip") instanceof HTMLElement));
    first.click();
    firstCopy.click();
    assert.equal(write.mock.callCount(), 0);
    assert.deepEqual(lumine.tooltips.findTooltips(first), []);

    const refreshedCopy = copy();
    refreshed.click();
    assert.equal(lumine.tooltips.findTooltips(refreshed).length, 1);
    provide(snippetService(t, "replacement", true));
    await Promise.resolve();
    const replacement = button();
    const replacementCopy = copy();
    assert.deepEqual(lumine.tooltips.findTooltips(refreshed), []);
    assert.deepEqual(lumine.tooltips.findTooltips(replacement), []);
    refreshedCopy.click();
    assert.equal(write.mock.callCount(), 0);
    replacement.click();
    assert.ok(
      document.querySelector(".snippet-body-tooltip").textContent.includes("Body for replacement"),
    );
    assert.equal(lumine.tooltips.findTooltips(replacement).length, 1);
    replacementCopy.click();
    assert.equal(write.mock.callCount(), 1);
    assert.ok(write.mock.calls[0].arguments[0].includes("Body for replacement"));

    await settings.destroy();
    replacement.click();
    replacementCopy.click();
    assert.deepEqual(lumine.tooltips.findTooltips(replacement), []);
    assert.equal(write.mock.callCount(), 1);
  });

  it("does not copy from an owner replaced while obtaining the snippet path", async (t) => {
    const write = t.mock.method(lumine.clipboard, "write", () => {});
    const first = snippetService(t, "first", true);
    first.service.getUserSnippetsPath = () => {
      provide(snippetService(t, "next", true));
      return "snippets.json";
    };
    provide(first);
    openDetail(t);
    await Promise.resolve();
    detail.element.querySelector(".snippet-copy-btn").click();
    await Promise.resolve();
    assert.equal(write.mock.callCount(), 0);
    assert.deepEqual(prefixes(), ["next"]);
  });

  globalThis.itWithDocumentFocus("opens the first tooltip on keyboard activation", async (t) => {
    const { ipcRenderer } = require("electron");
    provide(snippetService(t, "keyboard", true));
    openDetail(t);
    // Let Settings finish its initial focus restoration before focusing View.
    await conditionPromise(() => settings.panelCreateCallbacks.Core, "Settings navigation");
    const button = detail.element.querySelector(".snippet-view-btn");
    button.focus({ preventScroll: true });
    assert.equal(document.activeElement, button);
    for (const type of ["keyDown", "char", "keyUp"])
      await ipcRenderer.invoke("lumine:window", "sendInputEvent", { type, keyCode: "Enter" });
    await conditionPromise(
      () =>
        document.querySelector(".snippet-body-tooltip")?.textContent.includes("Body for keyboard"),
      "keyboard tooltip",
    );
    assert.equal(lumine.tooltips.findTooltips(button).length, 1);
  });
});
