const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const path = require("node:path");
let SearchSettingsPanel, recentSettings;

describe("SearchSettingsPanel", () => {
  let searchSettingsPanel;

  beforeEach(async () => {
    const pack = await lumine.packages.activatePackage("settings-view");
    const requireActive = createRequire(path.join(pack.path, "package.json"));
    SearchSettingsPanel = requireActive("./lib/search-settings-panel");
    recentSettings = requireActive("./lib/recent-settings");
    // The store is a module singleton, so anything an earlier spec opened would
    // otherwise still be listed here.
    await recentSettings.clear();
    searchSettingsPanel = new SearchSettingsPanel(null);
  });

  afterEach(() => {
    searchSettingsPanel.destroy();
  });

  describe("handleSettingsString", () => {
    it("handles null values", async () => {
      assert.equal(searchSettingsPanel.handleSettingsString(null), "");
    });

    it("converts uppercase to lowercase", async () => {
      assert.equal(searchSettingsPanel.handleSettingsString("Hello World"), "hello world");
    });
  });

  describe("getScore", () => {
    it("returns a positive score and match indexes for a matching query", async () => {
      const result = searchSettingsPanel.getScore("hello world", "hello");
      assert.ok(result.score > 0);
      assert.ok(result.matchIndexes.length > 0);
    });

    it("returns zero for non-matching and empty inputs", async () => {
      assert.deepEqual(searchSettingsPanel.getScore("hello", "xyz"), {
        score: 0,
        matchIndexes: [],
      });
      assert.deepEqual(searchSettingsPanel.getScore(null, "hello"), {
        score: 0,
        matchIndexes: [],
      });
    });
  });

  describe("generateRanks", () => {
    it("ranks primary fields", async () => {
      const result = searchSettingsPanel.generateRanks(
        "tab",
        "Tab Setting",
        "Just a friendly tab setting",
        "tabs",
        "tabSetting",
      );
      assert.ok(result.totalScore > 0);
      assert.ok(result.matchIndexes.length > 0);
    });

    it("allows description-only matches with a lower weight", async () => {
      const result = searchSettingsPanel.generateRanks(
        "indentation",
        "Width",
        "Controls automatic indentation behavior",
        "editor",
        "tabLength",
      );
      assert.ok(result.totalScore > 0);
    });
  });

  describe("schema collection", () => {
    it("recursively indexes nested settings without mutating their schemas", async () => {
      const schema = {
        example: {
          type: "object",
          properties: {
            group: {
              type: "object",
              title: "Group",
              properties: {
                child: {
                  type: "boolean",
                  title: "Child",
                  description: "A nested setting",
                },
              },
            },
          },
        },
      };

      const results = searchSettingsPanel.collectSettings(schema);
      assert.deepEqual(
        results.map((result) => result.path),
        ["example.group", "example.group.child"],
      );
      assert.equal(schema.example.properties.group.path, undefined);
      assert.equal(schema.example.properties.group.rank, undefined);
    });

    it("omits settings that have no editable destination", async () => {
      const results = searchSettingsPanel.collectSettings({
        core: {
          type: "object",
          properties: {
            customFileTypes: { type: "object", properties: {} },
            themes: { type: "array" },
          },
        },
      });
      assert.deepEqual(
        results.map((result) => result.path),
        ["core.themes"],
      );
    });
  });

  describe("query filters", () => {
    it("switches the active filter when a filter button is clicked", async () => {
      const editorButton = searchSettingsPanel.refs.filterGroup.querySelector(
        '[data-search-filter="editor"]',
      );
      editorButton.click();

      assert.equal(searchSettingsPanel.activeFilter, "editor");
      assert.ok(editorButton.classList.contains("selected"));
      assert.equal(editorButton.getAttribute("aria-pressed"), "true");
      assert.ok(
        !searchSettingsPanel.refs.filterGroup
          .querySelector('[data-search-filter="all"]')
          .classList.contains("selected"),
      );
    });

    it("supports case-insensitive namespace prefixes", async () => {
      assert.deepEqual(searchSettingsPanel.parseQuery("Editor: font size"), {
        filter: "editor",
        searchTerm: "font size",
      });
    });

    it("uses the selected filter when no prefix is present", async () => {
      searchSettingsPanel.activeFilter = "packages";
      assert.deepEqual(searchSettingsPanel.parseQuery("spell check"), {
        filter: "packages",
        searchTerm: "spell check",
      });
    });
  });

  describe("search states", () => {
    it("shows guidance before a query and a useful empty result message", async () => {
      assert.equal(isDisplayed(searchSettingsPanel.refs.resultsSection), false);
      assert.ok(searchSettingsPanel.refs.searchStatus.textContent.includes("Type a setting name"));

      searchSettingsPanel.updateSearchState("empty", { query: "does-not-exist" });
      assert.equal(isDisplayed(searchSettingsPanel.refs.resultsSection), false);
      assert.ok(searchSettingsPanel.refs.searchStatus.textContent.includes("No settings found"));
    });
  });

  describe("recently opened settings", () => {
    const cardKeys = (panel) =>
      Array.from(panel.refs.recentResults.querySelectorAll(".search-id")).map((element) =>
        element.textContent.trim(),
      );

    // The panel is never attached to the document here, which makes `toBeHidden`
    // trivially true, so assert on the property the panel actually sets.
    const sectionDisplay = (panel) => panel.refs.recentSection.style.display;

    it("hides the section when nothing has been opened yet", async () => {
      assert.equal(sectionDisplay(searchSettingsPanel), "none");
      assert.ok(searchSettingsPanel.refs.recentResults.children.length === 0);
    });

    it("lists the opened settings most recent first", async () => {
      await recentSettings.add("editor.fontSize");
      await recentSettings.add("core.closeDeletedFileTabs");
      searchSettingsPanel.renderRecentSettings();

      assert.equal(sectionDisplay(searchSettingsPanel), "");
      assert.deepEqual(cardKeys(searchSettingsPanel), [
        "core.closeDeletedFileTabs",
        "editor.fontSize",
      ]);
    });

    it("keeps concurrent recent additions and refreshes an already open initial panel", async () => {
      await Promise.all([
        recentSettings.add("editor.fontSize"),
        recentSettings.add("core.closeDeletedFileTabs"),
      ]);

      assert.deepEqual(recentSettings.getPaths(), ["core.closeDeletedFileTabs", "editor.fontSize"]);
      assert.deepEqual(cardKeys(searchSettingsPanel), [
        "core.closeDeletedFileTabs",
        "editor.fontSize",
      ]);
      await recentSettings.clear();
      assert.deepEqual(cardKeys(searchSettingsPanel), []);
      assert.equal(sectionDisplay(searchSettingsPanel), "none");
    });

    it("keeps the active search query and result cards when recent settings change", async (t) => {
      searchSettingsPanel.refs.searchEditor.setText("font");
      searchSettingsPanel.matchSettings();
      const results = searchSettingsPanel.searchResults.slice();
      assert.ok(results.length > 0);
      const renderRecent = t.mock.method(searchSettingsPanel, "renderRecentSettings");

      await recentSettings.add("editor.fontSize");
      await recentSettings.clear();

      assert.equal(searchSettingsPanel.refs.searchEditor.getText(), "font");
      assert.deepEqual(searchSettingsPanel.searchResults, results);
      assert.equal(renderRecent.mock.callCount(), 0);
    });

    it("skips a setting that is no longer in the schema", async () => {
      await recentSettings.add("no-such-package.someSetting");
      await recentSettings.add("editor.fontSize");
      searchSettingsPanel.renderRecentSettings();

      assert.deepEqual(cardKeys(searchSettingsPanel), ["editor.fontSize"]);
    });

    it("renders a card even when search metadata is enabled", async () => {
      // Recent entries carry no search score, so the card must not reach for one.
      lumine.config.set("settings-view.searchSettingsMetadata", true);
      await recentSettings.add("editor.fontSize");
      searchSettingsPanel.renderRecentSettings();

      assert.deepEqual(cardKeys(searchSettingsPanel), ["editor.fontSize"]);
    });

    it("replaces the list rather than appending to it on a rebuild", async () => {
      await recentSettings.add("editor.fontSize");
      searchSettingsPanel.renderRecentSettings();
      searchSettingsPanel.renderRecentSettings();

      assert.equal(searchSettingsPanel.refs.recentResults.children.length, 1);
    });

    it("hides the section once a query is being shown", async () => {
      await recentSettings.add("editor.fontSize");
      searchSettingsPanel.renderRecentSettings();
      assert.equal(sectionDisplay(searchSettingsPanel), "");

      searchSettingsPanel.updateSearchState("results", {
        query: "font",
        visibleCount: 1,
        totalCount: 1,
      });
      assert.equal(sectionDisplay(searchSettingsPanel), "none");

      searchSettingsPanel.updateSearchState("initial");
      assert.equal(sectionDisplay(searchSettingsPanel), "");
    });
  });
});

function isDisplayed(element) {
  return !!element && (element.offsetWidth !== 0 || element.offsetHeight !== 0);
}
