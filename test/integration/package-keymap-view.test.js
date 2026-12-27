const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const PackageKeymapView = require("../../lib/packages/package-keymap-view");
let view;

describe("PackageKeymapView", () => {
  beforeEach((testContext) => {
    // Just prevent this stuff from calling through, it doesn't matter for this test
    const getLoadedPackageResult = { keymaps: [] };
    testContext.mock.method(lumine.packages, "getLoadedPackage", () => getLoadedPackageResult);

    view = new PackageKeymapView({
      name: "test-package",
    });
  });

  afterEach(() => view.destroy());

  it("renders accessible package keybinding rows", () => {
    const row = view.elementForKeyBinding(
      {
        keystrokes: "ctrl-k",
        command: "test-package:run",
        selector: "lumine-text-editor",
      },
      { renderShortcut: true, shortcutRowSpan: 2 },
    );

    assert.equal(row.querySelector(".keystroke kbd").textContent, "ctrl-k");
    assert.equal(row.querySelector(".keystroke").rowSpan, 2);
    assert.equal(row.querySelector(".command").textContent, "test-package:run");
    assert.equal(row.querySelector(".selector").textContent, "lumine-text-editor");
    assert.equal(row.querySelector(".copy-keybinding").tagName, "BUTTON");
    assert.ok(row.querySelector(".copy-keybinding").getAttribute("aria-label").includes("ctrl-k"));
  });

  it("keeps a repeated shortcut available to the narrow card layout", () => {
    const row = view.elementForKeyBinding(
      {
        keystrokes: "ctrl-k",
        command: "test-package:other",
        selector: ".other-context",
      },
      { renderShortcut: false, shortcutRowSpan: 2 },
    );
    assert.ok(row.querySelector(".keystroke").classList.contains("keybinding-mobile-shortcut"));
  });

  it("escapes special characters in copied CSON overrides", (testContext) => {
    testContext.mock.method(lumine.keymaps, "getUserKeymapPath", () => "keymap.cson");
    view.writeKeyBindingToClipboard({
      selector: "lumine-text-editor[data-grammar~='css']",
      keystrokes: "ctrl-\\",
      command: "test-package:toggle's",
    });
    assert.equal(
      lumine.clipboard.read().replace(/\r\n/g, "\n"),
      String.raw`'lumine-text-editor[data-grammar~=\'css\']':
  'ctrl-\\': 'test-package:toggle\'s'`,
    );
  });

  it("should say a selector with no platform listed is compatible with the current one", () => {
    assert.equal(view.selectorIsCompatibleWithPlatform("lumine-text-editor", "win32"), true);
  });

  it("should say a selector with a platform other than the current is not compatible", () => {
    assert.equal(view.selectorIsCompatibleWithPlatform(".platform-darwin", "linux"), false);
    assert.equal(view.selectorIsCompatibleWithPlatform(".platform-win32", "darwin"), false);
  });

  it("should say a selector with the current platform listed is compatible", () => {
    assert.equal(view.selectorIsCompatibleWithPlatform(".platform-linux", "linux"), true);
    assert.equal(view.selectorIsCompatibleWithPlatform(".platform-win32", "win32"), true);
    assert.equal(view.selectorIsCompatibleWithPlatform(".platform-darwin", "darwin"), true);
  });

  it("matches platform names literally and requires the complete identifier", () => {
    assert.equal(view.selectorIsCompatibleWithPlatform(".platform-x11.1", "x11.1"), true);
    assert.equal(view.selectorIsCompatibleWithPlatform(".platform-x11a1", "x11.1"), false);
    assert.equal(view.selectorIsCompatibleWithPlatform(".platform-linux64", "linux"), false);
  });

  it("should say a selector with the current platform and others listed is compatible", () => {
    assert.equal(
      view.selectorIsCompatibleWithPlatform(".platform-linux, .platform-win32", "win32"),
      true,
    );
    assert.equal(
      view.selectorIsCompatibleWithPlatform(".platform-linux, .platform-win32", "linux"),
      true,
    );
  });
});
