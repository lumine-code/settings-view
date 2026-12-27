const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const SearchSettingView = require("../../lib/settings/search-setting-view");

describe("SearchSettingView", () => {
  let view;
  let settingsView;

  beforeEach((t) => {
    lumine.config.setSchema("search-test-package", {
      type: "object",
      properties: {
        nested: {
          type: "object",
          properties: {
            enabled: {
              type: "boolean",
              title: "Enable Search Test",
              description: "Enables the **test** feature.",
              default: false,
            },
          },
        },
      },
    });
    settingsView = { openSetting: t.mock.fn() };
    view = new SearchSettingView(
      {
        path: "search-test-package.nested.enabled",
        rank: { totalScore: 0.75, matchIndexes: [] },
      },
      settingsView,
      "search",
    );
  });

  afterEach(() => view.destroy());

  it("renders a native keyboard-focusable link", () => {
    assert.equal(
      view.refs.settingLink.getAttribute("href"),
      "lumine://config/packages/search-test-package",
    );
    assert.equal(view.refs.settingLink.tabIndex, 0);
  });

  it("opens and reveals the selected setting", () => {
    view.refs.settingLink.click();
    globalThis.assertCalledWith(settingsView.openSetting, "search-test-package.nested.enabled");
  });

  it("renders setting descriptions as sanitized markdown", () => {
    assert.equal(view.element.querySelector(".search-description strong").textContent, "test");
  });
});
