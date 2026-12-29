const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const KeybindingsPanel = require("../../lib/panels/keybindings-panel");

describe("KeybindingsPanel", function () {
  let [keyBindings, panel] = [];

  beforeEach(function (t) {
    assert.notEqual(lumine.keymaps, undefined);
    const keySource = `${lumine.application.getResourcePath()}${path.sep}keymaps`;
    keyBindings = [
      {
        source: keySource,
        keystrokes: "ctrl-a",
        command: "core:select-all",
        selector: ".editor, .platform-test",
      },
      {
        source: keySource,
        keystrokes: "ctrl-u",
        command: "core:undo",
        selector: ".platform-test",
      },
      {
        source: keySource,
        keystrokes: "ctrl-u",
        command: "core:undo",
        selector: ".platform-a, .platform-b",
      },
      {
        source: keySource,
        keystrokes: "shift-\\ \\",
        command: "core:undo",
        selector: ".editor",
      },
      {
        source: keySource,
        keystrokes: "ctrl-z'",
        command: "core:toggle",
        selector: "lumine-text-editor[data-grammar~='css']",
      },
    ];
    const getKeyBindingsResult = keyBindings;
    t.mock.method(lumine.keymaps, "getKeyBindings", () => getKeyBindingsResult);
    return (panel = new KeybindingsPanel());
  });

  afterEach(() => panel.destroy());

  it("loads and displays core key bindings", function () {
    assert.equal(panel.refs.keybindingRows.children.length, 3);

    const row = panel.refs.keybindingRows.children[0];
    assert.equal(row.querySelector(".keystroke").textContent, "ctrl-a");
    assert.equal(row.querySelector(".command").textContent, "core:select-all");
    assert.equal(row.querySelector(".source").textContent, "Core");
    assert.equal(row.querySelector(".selector").textContent, ".editor, .platform-test");
    assert.equal(panel.refs.resultStatus.textContent, "3 registered keybindings.");
    assert.equal(isDisplayed(panel.refs.emptyState), false);
  });

  it("uses accessible buttons for panel and row actions", () => {
    assert.equal(panel.refs.sourceFilters.getAttribute("role"), "group");
    assert.equal(
      panel.refs.sourceFilters.getAttribute("aria-label"),
      "Filter keybindings by source",
    );
    assert.equal(panel.refs.resultStatus.getAttribute("role"), "status");
    assert.equal(panel.refs.resultStatus.getAttribute("aria-live"), "polite");
    assert.equal(panel.refs.openKeymapButton.tagName, "BUTTON");
    assert.equal(panel.refs.resolverButton.tagName, "BUTTON");
    assert.equal(
      panel.refs.clearSearchButton.getAttribute("aria-label"),
      "Clear keybindings search",
    );
    const copyButton = panel.element.querySelector(".copy-keybinding");
    assert.equal(copyButton.tagName, "BUTTON");
    assert.ok(copyButton.getAttribute("aria-label").includes("ctrl-a"));
  });

  it("focuses search without laying out the result table", (t) => {
    Object.defineProperty(panel.element, "scrollTop", {
      configurable: true,
      value: 42,
      writable: true,
    });
    const focus = t.mock.method(panel.refs.searchEditor.element, "focus", () => {
      assert.equal(panel.refs.keybindingsTable.style.display, "none");
      panel.element.scrollTop = 0;
    });

    panel.focus();

    assert.ok(focus.mock.callCount() > 0);
    assert.equal(panel.refs.keybindingsTable.style.display, "");
    assert.equal(panel.element.scrollTop, 42);
  });

  it("resolves keybinding source paths once per reload", (t) => {
    const getUserKeymapPath = t.mock.method(lumine.keymaps, "getUserKeymapPath");

    panel.loadKeyBindings();
    panel.filterKeyBindings();

    assert.equal(getUserKeymapPath.mock.callCount(), 1);
  });

  it("windows thousands of bindings without spanning gaps or losing copy targets", async (t) => {
    panel.element.style.cssText = "height:260px;overflow:auto;width:800px";
    globalThis.attachToDOM(panel.element);
    const rows = Array.from({ length: 5000 }, (_, i) => ({
      ...keyBindings[0],
      command: "jump:" + i,
    }));
    panel.renderKeyBindings(rows, "");
    await conditionPromise(() => !!panel.viewport);
    const viewport = panel.viewport;
    assert.ok(viewport.mounted.size < 80);
    const row = viewport.reveal(4400);
    assert.equal(row.dataset.command, "jump:4400");
    const start = viewport.elementAt(viewport.start);
    assert.equal(start.firstElementChild.rowSpan, viewport.end - viewport.start);
    assert.ok(!start.firstElementChild.classList.contains("keybinding-mobile-shortcut"));
    const copy = t.mock.method(panel, "copyKeyBinding", () => {});
    row.querySelector("button").click();
    assert.equal(copy.mock.calls.at(-1).arguments[0], rows[4400]);
    panel.renderKeyBindings([rows[5]], "");
    assert.equal(viewport.disposed, true);
    assert.equal(panel.refs.keybindingRows.children.length, 1);
  });

  it("renders large keybinding lists in animation-frame batches", async () => {
    const bindings = Array.from({ length: 101 }, (_, index) => ({
      source: keyBindings[0].source,
      keystrokes: `ctrl-${index}`,
      command: `test:command-${index}`,
      selector: ".editor",
    }));
    const mockResult = bindings;
    lumine.keymaps.getKeyBindings.mock.mockImplementation(() => mockResult);
    await panel.destroy();

    panel = new KeybindingsPanel();
    panel.element.style.display = "none";

    assert.equal(panel.refs.keybindingRows.children.length, 0);
    await conditionPromise(() => !panel.renderFrame.pending);
    assert.equal(panel.refs.keybindingRows.children.length, 0);
    panel.show();
    await conditionPromise(() => panel.refs.keybindingRows.children.length === bindings.length);
  });

  it("groups only the latest large result and retires its next batch on synchronous replacement", async (t) => {
    // Hold only this panel's frames. Etch needs the real window's queue for
    // document updates, including the destruction awaited in afterEach.
    const callbacks = [];
    const owner = {
      requestAnimationFrame: (callback) => callbacks.push(callback),
      cancelAnimationFrame: t.mock.fn(),
    };
    const schedule = panel.renderFrame.schedule.bind(panel.renderFrame);
    t.mock.method(panel.renderFrame, "schedule", (target, callback) => {
      assert.equal(target, panel.element.ownerDocument.defaultView);
      schedule(owner, callback);
    });
    const stale = {
      ...keyBindings[0],
      get keystrokes() {
        throw new Error("Grouped an obsolete result");
      },
    };
    const latest = Array.from({ length: 101 }, (_, index) => ({
      ...keyBindings[0],
      command: `test:latest-${index}`,
    }));
    panel.renderKeyBindings(Array(101).fill(stale), "");
    panel.renderKeyBindings(latest, "");
    await new Promise((resolve) =>
      require("@lumine-code/etch").getScheduler().updateDocument(resolve),
    );
    assert.equal(callbacks.length, 1);
    callbacks[0](0);
    const rows = panel.refs.keybindingRows.children;
    assert.equal(rows.length, KeybindingsPanel.renderBatchSize());
    assert.equal(rows[0].querySelector(".keystroke").rowSpan, latest.length);
    assert.equal(rows[0].dataset.command, "test:latest-0");
    assert.equal(callbacks.length, 2);

    panel.renderKeyBindings([keyBindings[0]], "");
    assert.deepEqual(globalThis.callArgs(owner.cancelAnimationFrame), [[2]]);
    callbacks[1](16);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].dataset.command, keyBindings[0].command);
    assert.equal(panel.renderFrame.pending, false);
  });

  it("opens the user keymap and keybinding resolver from the header", (t) => {
    t.mock.method(lumine.commands, "dispatch", () => {});
    const workspaceElement = lumine.views.getView(lumine.workspace);

    panel.refs.openKeymapButton.click();
    globalThis.assertCalledWith(
      lumine.commands.dispatch,
      workspaceElement,
      "application:open-your-keymap",
    );

    panel.refs.resolverButton.click();
    globalThis.assertCalledWith(
      lumine.commands.dispatch,
      workspaceElement,
      "keybinding-resolver:toggle",
    );
  });

  describe("when a keybinding is copied", function () {
    describe("when the keybinding file ends in .cson", () =>
      it("writes a CSON snippet to the clipboard", function (t) {
        t.mock.method(lumine.keymaps, "getUserKeymapPath", () => "keymap.cson");
        panel.element.querySelector(".copy-keybinding").click();
        assert.equal(
          lumine.clipboard.read().replace(/\r\n/g, "\n"),
          `\
'.editor, .platform-test':
  'ctrl-a': 'core:select-all'\
`,
        );
      }));

    describe("when the keybinding file ends in .json", () =>
      it("writes a JSON snippet to the clipboard", function (t) {
        t.mock.method(lumine.keymaps, "getUserKeymapPath", () => "keymap.json");
        panel.element.querySelector(".copy-keybinding").click();
        assert.equal(
          lumine.clipboard.read().replace(/\r\n/g, "\n"),
          `\
".editor, .platform-test": {
  "ctrl-a": "core:select-all"
}\
`,
        );
      }));

    describe("when the keybinding contains special characters", function () {
      it("escapes the backslashes before copying", function (t) {
        t.mock.method(lumine.keymaps, "getUserKeymapPath", () => "keymap.cson");
        panel.element.querySelectorAll(".copy-keybinding")[2].click();
        assert.equal(
          lumine.clipboard.read().replace(/\r\n/g, "\n"),
          `\
'.editor':
  'shift-\\\\ \\\\': 'core:undo'\
`,
        );
      });

      it("escapes the single quotes before copying", function (t) {
        t.mock.method(lumine.keymaps, "getUserKeymapPath", () => "keymap.cson");
        panel.element.querySelectorAll(".copy-keybinding")[1].click();
        assert.equal(
          lumine.clipboard.read().replace(/\r\n/g, "\n"),
          `\
'lumine-text-editor[data-grammar~=\\'css\\']':
  'ctrl-z\\'': 'core:toggle'\
`,
        );
      });
    });

    it("shows feedback after copying", () => {
      const copyButton = panel.element.querySelector(".copy-keybinding");
      copyButton.click();
      assert.equal(copyButton.textContent, "Copied");
      assert.ok(copyButton.classList.contains("copied"));
    });
  });

  describe("when the key bindings change", () =>
    it("reloads the key bindings", async () => {
      keyBindings.push({
        source: lumine.keymaps.getUserKeymapPath(),
        keystrokes: "ctrl-b",
        command: "core:undo",
        selector: ".editor",
      });
      lumine.keymaps.emitter.emit("did-reload-keymap");

      await conditionPromise(
        () => panel.refs.keybindingRows.children.length === 4,
        "the new keybinding to show up in the keybinding panel",
      );

      const row = panel.refs.keybindingRows.children[1];
      assert.equal(row.querySelector(".keystroke").textContent, "ctrl-b");
      assert.equal(row.querySelector(".command").textContent, "core:undo");
      assert.equal(row.querySelector(".source").textContent, "User");
      assert.equal(row.querySelector(".selector").textContent, ".editor");
    }));

  describe("when searching key bindings", function () {
    it("find case-insensitive results", function () {
      keyBindings.push({
        source: `${lumine.application.getResourcePath()}${path.sep}keymaps`,
        keystrokes: "F11",
        command: "window:toggle-full-screen",
        selector: "body",
      });
      lumine.keymaps.emitter.emit("did-reload-keymap");

      panel.filterKeyBindings(keyBindings, "f11");

      assert.equal(panel.refs.keybindingRows.children.length, 1);

      const row = panel.refs.keybindingRows.children[0];
      assert.equal(row.querySelector(".keystroke").textContent, "F11");
      assert.equal(row.querySelector(".command").textContent, "window:toggle-full-screen");
      assert.equal(row.querySelector(".source").textContent, "Core");
      assert.equal(row.querySelector(".selector").textContent, "body");
    });

    it("performs a match for each keyword across separate fields", function () {
      panel.filterKeyBindings(keyBindings, "core ctrl-a");

      assert.equal(panel.refs.keybindingRows.children.length, 1);

      const row = panel.refs.keybindingRows.children[0];
      assert.equal(row.querySelector(".keystroke").textContent, "ctrl-a");
      assert.equal(row.querySelector(".command").textContent, "core:select-all");
      assert.equal(row.querySelector(".source").textContent, "Core");
      assert.equal(row.querySelector(".selector").textContent, ".editor, .platform-test");
    });

    it("supports fuzzy command keywords", () => {
      panel.filterKeyBindings(keyBindings, "slct al");
      assert.equal(panel.refs.keybindingRows.children.length, 1);
      assert.equal(
        panel.refs.keybindingRows.children[0].querySelector(".command").textContent,
        "core:select-all",
      );
    });

    it("shows an empty state when nothing matches", () => {
      panel.filterKeyBindings(keyBindings, "nothing-will-match-this");
      assert.equal(panel.refs.keybindingRows.children.length, 0);
      assert.equal(isDisplayed(panel.refs.keybindingsTable), false);
      assert.equal(panel.refs.emptyState.style.display, "");
      assert.ok(panel.refs.emptyState.textContent.includes("No keybindings match"));
      assert.equal(panel.refs.resultStatus.textContent, "No matching keybindings.");
    });
  });

  describe("source filters", () => {
    beforeEach(() => {
      keyBindings.push({
        source: lumine.keymaps.getUserKeymapPath(),
        keystrokes: "ctrl-b",
        command: "core:undo",
        selector: ".editor",
      });
      panel.loadKeyBindings();
    });

    it("switches filters using the source buttons", () => {
      panel.refs.userSourceFilter.click();
      assert.equal(panel.activeSourceFilter, "user");
      assert.ok(panel.refs.userSourceFilter.classList.contains("selected"));
      assert.ok(!panel.refs.allSourceFilter.classList.contains("selected"));
      assert.equal(panel.refs.keybindingRows.children.length, 1);
      assert.equal(panel.refs.keybindingRows.querySelector(".source").textContent, "User");
    });
  });

  it("groups identical shortcuts across their context rows", () => {
    keyBindings.push({
      source: `${lumine.application.getResourcePath()}${path.sep}keymaps`,
      keystrokes: "ctrl-a",
      command: "editor:select-all",
      selector: "lumine-text-editor",
    });
    panel.loadKeyBindings();

    const duplicateRows = Array.from(panel.refs.keybindingRows.children).filter(
      (row) => row.dataset.keystrokes === "ctrl-a",
    );
    assert.equal(duplicateRows.length, 2);
    assert.equal(duplicateRows[0].querySelector(".keystroke").rowSpan, 2);
    assert.ok(
      duplicateRows[1].querySelector(".keystroke").classList.contains("keybinding-mobile-shortcut"),
    );
  });
});

function isDisplayed(element) {
  return !!element && (element.offsetWidth !== 0 || element.offsetHeight !== 0);
}
