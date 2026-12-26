const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { TextBuffer } = require("lumine");

function giantSource() {
  let source = TextBuffer.createTextSnapshot("x".repeat(32768));
  while (source.canMaterialize()) source = source.replace(source.length, source.length, source);
  return source;
}

describe("Settings input budgets", () => {
  let owned = [];
  beforeEach(async () => {
    await lumine.packages.activatePackage("settings-view");
  });
  afterEach(async () => {
    for (const item of owned.reverse()) await item.destroy();
    owned = [];
  });
  function own(item) {
    owned.push(item);
    return item;
  }
  function guard(t, editor, limit) {
    const original = editor.getText;
    return t.mock.method(editor, "getText", () => {
      if (editor.getBuffer().getLength() > limit)
        throw new Error("oversized input must not be read");
      return original.call(editor);
    });
  }

  it("checks query metadata, displays a recoverable message and preserves the complete draft", (t) => {
    const readInput = require("../../lib/read-input"),
      editor = own(lumine.workspace.buildTextEditor({ mini: true }));
    const parent = document.createElement("div");
    parent.appendChild(editor.element);
    const source = giantSource();
    editor.getBuffer().setText(source);
    const read = guard(t, editor, 4096);
    assert.equal(readInput(editor), null);
    assert.equal(read.mock.callCount(), 0);
    assert.ok(parent.textContent.includes("draft has been preserved"));
    assert.equal(editor.getBuffer().getTextSnapshot().equals(source), true);
    editor.setText("complete query");
    assert.equal(readInput(editor), "complete query");
    assert.equal(parent.querySelector(".settings-input-budget-message"), null);
  });

  it("refuses oversized selector commits and predefined list refreshes without losing the draft", (t) => {
    const Editor = require("../../lib/predefined-values-editor"),
      control = own(new Editor({ values: [".source.js"] }));
    const committed = t.mock.fn();
    control.onDidCommit(committed);
    const source = giantSource();
    guard(t, control.editor, 4096);
    control.editor.getBuffer().setText(source);
    control.commit();
    control.setValues([".source.js", ".source.py"]);
    control.syncSelection();
    assert.equal(committed.mock.callCount(), 0);
    assert.equal(control.editor.getBuffer().getTextSnapshot().equals(source), true);
    control.editor.setText(".source.py");
    control.commit();
    assert.deepEqual(
      committed.mock.calls.map((call) => call.arguments),
      [[".source.py"]],
    );
  });

  it("retires a pending setting value and preserves an oversized draft on refresh and blur", (t) => {
    const Panel = require("../../lib/settings-panel");
    lumine.config.setSchema("budget-fixture", {
      type: "object",
      properties: { value: { type: "string", default: "default" } },
    });
    const panel = own(new Panel({ namespace: "budget-fixture", includeTitle: false }));
    const element = panel.element.querySelector('[id="budget-fixture.value"]'),
      editor = element.getModel();
    editor.setText("pending");
    assert.equal(panel.pendingEditorChanges.has(editor), true);
    const source = giantSource();
    guard(t, editor, 1048576);
    editor.getBuffer().setText(source);
    assert.equal(panel.pendingEditorChanges.has(editor), false);
    panel.setText(editor, "budget-fixture.value", "string", "external refresh");
    element.dispatchEvent(new FocusEvent("blur"));
    assert.equal(editor.getBuffer().getTextSnapshot().equals(source), true);
    assert.equal(lumine.config.get("budget-fixture.value"), "default");
    editor.setText("fixed");
    panel.pendingEditorChanges.get(editor).commit();
    assert.equal(lumine.config.get("budget-fixture.value"), "fixed");
  });

  it("clears settings search results and recovers without using a shortened query", (t) => {
    const Panel = require("../../lib/search-settings-panel"),
      panel = own(new Panel(null));
    const editor = panel.refs.searchEditor;
    guard(t, editor, 4096);
    editor.getBuffer().setText(giantSource());
    panel.matchSettings();
    assert.ok(panel.searchResults.length === 0);
    assert.equal(panel.searchState, "unavailable");
    assert.ok(panel.refs.searchStatus.textContent.includes("unavailable"));
    editor.setText("font size");
    panel.matchSettings();
    assert.notEqual(panel.searchState, "unavailable");
  });

  it("retires package search presentation before any remote query is started", (t) => {
    const Panel = require("../../lib/install-panel"),
      editor = own(lumine.workspace.buildTextEditor({ mini: true }));
    const panel = Object.create(Panel.prototype);
    panel.refs = { searchEditor: editor, browseArea: document.createElement("div") };
    panel.catalogFetched = true;
    panel.clearSearchResults = t.mock.fn();
    panel.performSearchForQuery = t.mock.fn();
    guard(t, editor, 4096);
    editor.getBuffer().setText(giantSource());
    panel.performSearch();
    assert.ok(panel.clearSearchResults.mock.callCount() > 0);
    assert.equal(panel.performSearchForQuery.mock.callCount(), 0);
    editor.setText("complete-query");
    panel.performSearch();
    assert.deepEqual(
      panel.performSearchForQuery.mock.calls.map((call) => call.arguments),
      [["complete-query"]],
    );
  });
  for (const moduleName of ["themes-panel", "installed-packages-panel"]) {
    it(`retires ${moduleName} cards and counts for an unavailable query`, (t) => {
      const Panel = require(`../../lib/${moduleName}`),
        editor = own(lumine.workspace.buildTextEditor({ mini: true }));
      const panel = Object.create(Panel.prototype);
      panel.element = document.createElement("div");
      const card = document.createElement("div");
      card.className = "package-card";
      panel.element.appendChild(card);
      panel.refs = { filterEditor: editor, totalPackages: document.createElement("span") };
      panel.filterPackageListByText = t.mock.fn();
      guard(t, editor, 4096);
      editor.getBuffer().setText(giantSource());
      panel.matchPackages();
      assert.equal(card.classList.contains("hidden"), true);
      assert.equal(panel.refs.totalPackages.textContent, "Unavailable");
      assert.equal(panel.filterPackageListByText.mock.callCount(), 0);
      editor.setText("complete");
      panel.matchPackages();
      assert.deepEqual(
        panel.filterPackageListByText.mock.calls.map((call) => call.arguments),
        [["complete"]],
      );
    });
  }

  it("retires keybinding results when the complete query is unavailable", (t) => {
    const Panel = require("../../lib/keybindings-panel"),
      editor = own(lumine.workspace.buildTextEditor({ mini: true }));
    const panel = Object.create(Panel.prototype);
    panel.refs = { searchEditor: editor };
    panel.keyBindings = [];
    panel.renderKeyBindings = t.mock.fn();
    guard(t, editor, 4096);
    editor.getBuffer().setText(giantSource());
    panel.filterKeyBindings();
    assert.deepEqual(
      panel.renderKeyBindings.mock.calls.map((call) => call.arguments),
      [[[], ""]],
    );
  });
});
