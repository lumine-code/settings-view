const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const tick = require("../../spec/helpers/test-timers")();

const SettingsPanel = require("../../lib/settings/settings-panel");
const PredefinedValuesEditor = require("../../lib/settings/predefined-values-editor");
const scopeContext = require("../../lib/settings/scope-context");
const { forElement: selectBoxForElement } = require("../../lib/controls/select-box");
const { getSettingTitle } = require("../../lib/controls/rich-title");

describe("SettingsPanel", () => {
  let settingsPanel = null;
  const editorTooltips = (element) =>
    lumine.tooltips.findTooltips(element.closest(".editor-container"));

  beforeEach(() => {
    scopeContext.set(null);
    scopeContext.setTarget("global");
  });
  afterEach(() => {
    settingsPanel?.destroy();
    settingsPanel = null;
    scopeContext.set(null);
    scopeContext.setTarget("global");
  });

  describe("sorted settings", () => {
    beforeEach(() => {
      const config = {
        type: "object",
        properties: {
          bar: {
            title: "Bar",
            description: "The bar setting",
            type: "boolean",
            default: true,
          },
          haz: {
            title: "Haz",
            description: "The haz setting",
            type: "string",
            default: "haz",
          },
          zing: {
            title: "Zing",
            description: "The zing setting",
            type: "string",
            default: "zing",
            order: 1,
          },
          zang: {
            title: "Zang",
            description: "The baz setting",
            type: "string",
            default: "zang",
            order: 100,
          },
          enum: {
            title: "An enum",
            type: "string",
            default: "one",
            enum: [{ value: "one", description: "One" }, "Two"],
          },
          radio: {
            title: "An enum with radio buttons",
            radio: true,
            type: "string",
            default: "Two",
            enum: [{ value: "one", description: "One" }, "Two"],
          },
        },
      };
      lumine.config.setSchema("foo", config);
      lumine.config.setDefaults("foo", { gong: "gong" });
      assert.equal(Object.keys(lumine.config.get("foo")).length, 7);
      settingsPanel = new SettingsPanel({ namespace: "foo", includeTitle: false });
    });

    it("inspects each key once per reload and refreshes controls after the snapshot expires", (t) => {
      const read = t.mock.method(lumine.config, "inspect");
      settingsPanel.reload();
      const keys = read.mock.calls
        .map(({ arguments: [key] }) => key)
        .filter((key) => key.startsWith("foo."));
      assert.ok(keys.includes("foo.bar"));
      assert.equal(new Set(keys).size, keys.length);
      const checkbox = settingsPanel.element.querySelector('[id="foo.bar"]');
      assert.equal(checkbox.checked, true);
      lumine.config.set("foo.bar", false);
      assert.equal(checkbox.checked, false);
    });

    it("sorts settings by order, then by schema definition order", () => {
      const settings = lumine.config.get("foo");
      assert.equal(Object.keys(settings).length, 7);
      const sortedSettings = settingsPanel.sortSettings("foo", settings);
      // Explicit `order` wins first, then settings fall back to the order they
      // are declared in the schema (not alphabetical). `gong` has no schema
      // entry, so it sinks to the end.
      assert.equal(sortedSettings[0], "zing");
      assert.equal(sortedSettings[1], "zang");
      assert.equal(sortedSettings[2], "bar");
      assert.equal(sortedSettings[3], "haz");
      assert.equal(sortedSettings[4], "enum");
      assert.equal(sortedSettings[5], "radio");
      assert.equal(sortedSettings[6], "gong");
    });

    it("gracefully deals with a null settings object", () => {
      const sortedSettings = settingsPanel.sortSettings("foo", null);
      assert.notEqual(sortedSettings, null);
      assert.equal(sortedSettings.length, 0);
    });

    it("keeps declaration order for tied priorities and input order for undeclared keys", () => {
      lumine.config.setSchema("ordered", {
        type: "object",
        properties: {
          zebra: { type: "string", order: 0 },
          apple: { type: "string", order: 0 },
          first: { type: "string", order: -1 },
          last: { type: "string" },
        },
      });
      const settings = { extraB: 1, last: 2, apple: 3, first: 4, extraA: 5, zebra: 6 };
      assert.deepEqual(settingsPanel.sortSettings("ordered", settings), [
        "first",
        "zebra",
        "apple",
        "last",
        "extraB",
        "extraA",
      ]);
    });

    it("prefers schema titles and keeps dotted setting labels distinct from package names", () => {
      assert.equal(getSettingTitle("foo.bar", "unusedOverride"), "Bar");
      for (const [name, expected] of [
        ["github.editorFontSize", "GitHub Editor Font Size"],
        ["api.http___server", "Api Http server"],
        ["server.HOST_port", "Server  H O S T port"],
        ["__foo__bar__", "Foo bar"],
        ["markdown-preview", "Markdown-preview"],
        [null, ""],
      ]) {
        assert.equal(getSettingTitle("foo.noTitle", name), expected);
      }
    });

    it("presents enum options with their descriptions", () => {
      const select = settingsPanel.element.querySelector("#foo\\.enum");
      const selectBox = selectBoxForElement(select);
      const pairs = selectBox.items.map((item) => [item.value, item.label]);
      assert.deepEqual(pairs, [
        ["one", "One"],
        ["Two", "Two"],
      ]);

      selectBox.setValue("Two", { emit: true });
      assert.equal(lumine.config.get("foo.enum"), "Two");
    });

    it("presents radio options with their descriptions", () => {
      const radio = settingsPanel.element.querySelector("#foo\\.radio");
      const options = (() => {
        const result = [];
        for (let label of Array.from(radio.querySelectorAll("label"))) {
          const button = label.querySelector('input[type=radio][name="foo.radio"]');
          result.push([button.id, button.value, label.innerText]);
        }
        return result;
      })();
      assert.deepEqual(options, [
        ["foo.radio[one]", "one", "One"],
        ["foo.radio[Two]", "Two", "Two"],
      ]);
    });
  });

  describe("hidden settings", () => {
    beforeEach(() => {
      lumine.config.setSchema("hidden-settings", {
        type: "object",
        properties: {
          visible: {
            title: "Visible",
            type: "boolean",
            default: true,
          },
          private: {
            title: "Private",
            type: "boolean",
            default: true,
            hidden: true,
          },
        },
      });
      settingsPanel = new SettingsPanel({ namespace: "hidden-settings", includeTitle: false });
    });

    afterEach(() => settingsPanel.destroy());

    it("keeps hidden values configurable without rendering their controls", () => {
      const visibleControl = settingsPanel.element.querySelector(
        '[data-setting-key="hidden-settings.visible"]',
      );
      const privateControl = settingsPanel.element.querySelector(
        '[data-setting-key="hidden-settings.private"]',
      );

      assert.equal(lumine.config.get("hidden-settings.private"), true);
      assert.notEqual(visibleControl, null);
      assert.equal(privateControl, null);
    });
  });

  describe("copying a setting key", () => {
    beforeEach(() => {
      lumine.config.setSchema("kopy", {
        type: "object",
        properties: {
          flag: {
            title: "Flag",
            description: "A boolean setting",
            type: "boolean",
            default: false,
          },
          group: {
            title: "Group",
            description: "An object, so its key sits inside the collapsible heading",
            type: "object",
            properties: {
              nested: {
                title: "Nested",
                description: "The nested setting",
                type: "string",
                default: "nested",
              },
            },
          },
        },
      });
      settingsPanel = new SettingsPanel({ namespace: "kopy", includeTitle: false });
      globalThis.attachToDOM(settingsPanel.element);
      lumine.clipboard.write("");
    });

    afterEach(() => {
      settingsPanel.destroy();
    });

    const keyElementFor = (keyPath) =>
      settingsPanel.element.querySelector(
        `.control-group[data-setting-key="${keyPath}"] .setting-key`,
      );

    it("shows the key only in the title tooltip and copies it even when inherited", () => {
      const keyElement = keyElementFor("kopy.flag");
      assert.equal(keyElement.textContent, "Flag");
      assert.equal(keyElement.disabled, false);
      const tooltip = lumine.tooltips.findTooltips(keyElement)[0].options.item;
      assert.equal(tooltip.textContent, "Click to copy kopy.flag");
      assert.equal(tooltip.querySelector("code").textContent, "kopy.flag");
      keyElement.click();

      assert.equal(lumine.clipboard.read(), "kopy.flag");
      assert.equal(keyElement.classList.contains("copied"), true);

      tick(1200);
      assert.equal(keyElement.classList.contains("copied"), false);
      settingsPanel.reload();
      assert.equal(lumine.tooltips.findTooltips(keyElement).length, 0);
    });

    it("only toggles an editable boolean when clicking its checkbox", () => {
      lumine.config.set("kopy.flag", false);
      const title = keyElementFor("kopy.flag");
      const checkbox = settingsPanel.element.querySelector('[id="kopy.flag"]');
      assert.equal(checkbox.disabled, false);
      assert.equal(checkbox.getAttribute("aria-label"), "Flag");
      title.click();

      assert.equal(lumine.clipboard.read(), "kopy.flag");
      assert.equal(lumine.config.get("kopy.flag"), false);
      checkbox.click();
      assert.equal(lumine.config.get("kopy.flag"), true);
    });

    it("does not collapse the group when the key belongs to a sub-section heading", () => {
      const section = settingsPanel.element.querySelector(".sub-section");
      assert.equal(section.classList.contains("collapsed"), false);

      keyElementFor("kopy.group").click();

      assert.equal(lumine.clipboard.read(), "kopy.group");
      assert.equal(section.classList.contains("collapsed"), false);
      section.querySelector(".sub-section-heading").click();
      assert.equal(section.classList.contains("collapsed"), true);
    });

    it("moves the flash to the most recently copied key", () => {
      const flag = keyElementFor("kopy.flag");
      const nested = keyElementFor("kopy.group.nested");

      flag.click();
      nested.click();

      assert.equal(lumine.clipboard.read(), "kopy.group.nested");
      assert.equal(flag.classList.contains("copied"), false);
      assert.equal(nested.classList.contains("copied"), true);
    });
  });

  describe("default settings", () => {
    beforeEach(() => {
      const config = {
        type: "object",
        properties: {
          haz: {
            name: "haz",
            title: "Haz",
            description: "The haz setting",
            type: "string",
            default: "haz",
          },
          qux: {
            name: "qux",
            title: "Qux",
            description: "The qux setting",
            type: "string",
            default: "a",
            enum: [
              { value: "a", description: "Alice" },
              { value: "b", description: "Bob" },
            ],
          },
          testZero: {
            name: "testZero",
            title: "Test Zero",
            description: "Setting for testing zero as a default",
            type: "integer",
            default: 0,
          },
          radio: {
            title: "An enum with radio buttons",
            radio: true,
            type: "string",
            default: "Two",
            enum: [{ value: "one", description: "One" }, "Two", "Three"],
          },
        },
      };
      lumine.config.setSchema("foo", config);
      lumine.config.setDefaults("foo", { gong: "gong" });
      assert.equal(Object.keys(lumine.config.get("foo")).length, 5);
      settingsPanel = new SettingsPanel({ namespace: "foo", includeTitle: false });
    });

    it("keeps a value explicitly set to the default", () => {
      assert.equal(settingsPanel.getDefault("foo.haz"), "haz");
      assert.equal(settingsPanel.isDefault("foo.haz"), true);
      settingsPanel.set("foo.haz", "haz");
      assert.equal(settingsPanel.isDefault("foo.haz"), false);
    });

    it("can be overwritten", () => {
      assert.equal(settingsPanel.getDefault("foo.haz"), "haz");
      assert.equal(settingsPanel.isDefault("foo.haz"), true);
      settingsPanel.set("foo.haz", "newhaz");
      assert.equal(settingsPanel.isDefault("foo.haz"), false);
      assert.equal(lumine.config.get("foo.haz"), "newhaz");
    });

    it("ignores project-specific overrides", () => {
      lumine.project.replace({
        originPath: "TEST",
        config: {
          foo: {
            haz: "newhaz",
          },
        },
      });
      assert.equal(settingsPanel.isDefault("foo.haz"), true);
      assert.equal(lumine.config.get("foo.haz"), "newhaz");
    });

    it("has a tooltip showing the default value", () => {
      const hazEditor = settingsPanel.element.querySelector('[id="foo.haz"]');
      const tooltips = editorTooltips(hazEditor);
      assert.equal(tooltips.length, 1);
      const { title } = tooltips[0].options;
      assert.equal(hazEditor.getModel().getText(), "haz");
      assert.equal(title(), "Default: haz");
    });

    it("has a tooltip showing the description of the default value", () => {
      const quxEditor = settingsPanel.element.querySelector('[id="foo.qux"]');
      const tooltips = lumine.tooltips.findTooltips(quxEditor);
      assert.equal(tooltips.length, 1);
      const { title } = tooltips[0].options;
      assert.equal(title(), "Default: Alice");
      assert.equal(tooltips[0].getTitle(), "Default: Alice");
      assert.equal(quxEditor.title, "");

      settingsPanel.set("foo.qux", "b");
      assert.equal(tooltips[0].getTitle(), "Default: Alice");
      assert.equal(quxEditor.title, "");
    });

    // Regression test for #783
    it("allows 0 to be a default", () => {
      const zeroEditor = settingsPanel.element.querySelector('[id="foo.testZero"]');
      assert.equal(zeroEditor.getModel().getText(), "0");
      assert.ok(!zeroEditor.getModel().getPlaceholderText());

      assert.equal(settingsPanel.getDefault("foo.testZero"), 0);
      assert.equal(settingsPanel.isDefault("foo.testZero"), true);

      settingsPanel.set("foo.testZero", 15);
      assert.equal(settingsPanel.isDefault("foo.testZero"), false);

      settingsPanel.set("foo.testZero", 0);
      assert.equal(settingsPanel.isDefault("foo.testZero"), false);
    });

    it("selects the default choice for radio options", () => {
      assert.equal(settingsPanel.getDefault("foo.radio"), "Two");
      settingsPanel.set("foo.radio", "Two");
      assert.equal(settingsPanel.element.querySelector("#foo\\.radio\\[Two\\]").checked, true);
    });

    describe("scoped settings", () => {
      beforeEach(() => {
        const schema = {
          scopes: {
            ".source.python": {
              default: 4,
            },
          },
        };

        lumine.config.setScopedDefaultsFromSchema("editor.tabLength", schema);
        assert.equal(lumine.config.get("editor.tabLength"), 2);
      });

      it("displays the scoped default", () => {
        scopeContext.set(".source.python");
        settingsPanel = new SettingsPanel({
          namespace: "editor",
          includeTitle: false,
        });
        const tabLengthEditor = settingsPanel.element.querySelector('[id="editor.tabLength"]');
        assert.equal(tabLengthEditor.getModel().getText(), "4");
        assert.equal(tabLengthEditor.getModel().isReadOnly(), true);
      });

      it("allows the scoped setting to be changed to its normal default if the unscoped value is different", () => {
        lumine.config.set("editor.tabLength", 8);
        scopeContext.set(".source.js");

        settingsPanel = new SettingsPanel({
          namespace: "editor",
          includeTitle: false,
        });
        const tabLengthEditor = settingsPanel.element.querySelector('[id="editor.tabLength"]');
        assert.equal(tabLengthEditor.getModel().getText(), "8");

        // This is the unscoped default, but it differs from the current unscoped value
        settingsPanel.set("editor.tabLength", 2);
        assert.equal(tabLengthEditor.getModel().getText(), "2");
        assert.equal(lumine.config.get("editor.tabLength", { scope: ["source.js"] }), 2);
      });

      it("allows the scoped setting to be changed to the unscoped default if it is different", () => {
        scopeContext.set(".source.python");
        settingsPanel = new SettingsPanel({
          namespace: "editor",
          includeTitle: false,
        });
        const tabLengthEditor = settingsPanel.element.querySelector('[id="editor.tabLength"]');
        assert.equal(tabLengthEditor.getModel().getText(), "4");

        // This is the unscoped default, but it differs from the scoped default
        settingsPanel.set("editor.tabLength", 2);
        assert.equal(tabLengthEditor.getModel().getText(), "2");
        assert.equal(lumine.config.get("editor.tabLength", { scope: ["source.python"] }), 2);
      });
    });
  });

  describe("grouped settings", () => {
    beforeEach(() => {
      const config = {
        type: "object",
        properties: {
          barGroup: {
            type: "object",
            title: "Bar group",
            description: "description of bar group",
            properties: {
              bar: {
                title: "Bar",
                description: "The bar setting",
                type: "boolean",
                default: false,
              },
            },
          },
          bazGroup: {
            type: "object",
            collapsed: true,
            properties: {
              baz: {
                title: "Baz",
                description: "The baz setting",
                type: "boolean",
                default: false,
              },
            },
          },
          zing: {
            type: "string",
            default: "",
          },
        },
      };
      lumine.config.setSchema("foo", config);
      assert.equal(Object.keys(lumine.config.get("foo")).length, 3);
      settingsPanel = new SettingsPanel({ namespace: "foo", includeTitle: false });
    });

    it("ensures that only grouped settings have a group title", () => {
      assert.equal(
        settingsPanel.element.querySelectorAll(".section-container > .section-body").length,
        1,
      );
      const controlGroups = settingsPanel.element.querySelectorAll(
        ".section-body > .control-group",
      );
      assert.equal(controlGroups.length, 3);
      assert.equal(
        controlGroups[0].querySelectorAll(".sub-section .sub-section-heading").length,
        1,
      );
      assert.equal(
        controlGroups[0].querySelector(".sub-section .sub-section-heading").textContent,
        "Bar group",
      );
      assert.equal(controlGroups[0].querySelectorAll(".sub-section .sub-section-body").length, 1);
      let subsectionBody = controlGroups[0].querySelector(".sub-section .sub-section-body");
      assert.equal(subsectionBody.querySelectorAll(".control-group").length, 1);
      assert.equal(
        controlGroups[1].querySelectorAll(".sub-section .sub-section-heading").length,
        1,
      );
      assert.equal(
        controlGroups[1].querySelector(".sub-section .sub-section-heading").textContent,
        "Baz Group",
      );
      assert.equal(controlGroups[1].querySelectorAll(".sub-section .sub-section-body").length, 1);
      subsectionBody = controlGroups[1].querySelector(".sub-section .sub-section-body");
      assert.equal(subsectionBody.querySelectorAll(".control-group").length, 1);
      assert.equal(controlGroups[2].querySelectorAll(".sub-section").length, 0);
      assert.equal(controlGroups[2].querySelectorAll(".sub-section-heading").length, 0);
    });

    it("ensures grouped settings are collapsable", () => {
      assert.equal(
        settingsPanel.element.querySelectorAll(".section-container > .section-body").length,
        1,
      );
      const controlGroups = settingsPanel.element.querySelectorAll(
        ".section-body > .control-group",
      );
      assert.equal(controlGroups.length, 3);
      // Bar group
      assert.equal(
        controlGroups[0].querySelectorAll(".sub-section .sub-section-heading").length,
        1,
      );
      assert.equal(
        controlGroups[0]
          .querySelector(".sub-section .sub-section-heading")
          .classList.contains("has-items"),
        true,
      );
      // Baz Group
      assert.equal(
        controlGroups[1].querySelectorAll(".sub-section .sub-section-heading").length,
        1,
      );
      assert.equal(
        controlGroups[1]
          .querySelector(".sub-section .sub-section-heading")
          .classList.contains("has-items"),
        true,
      );
      // Should be already collapsed
      assert.equal(
        controlGroups[1]
          .querySelector(".sub-section .sub-section-heading")
          .parentElement.classList.contains("collapsed"),
        true,
      );
    });

    it("ensures grouped settings can have a description", () => {
      assert.equal(
        settingsPanel.element.querySelectorAll(".section-container > .section-body").length,
        1,
      );
      const controlGroups = settingsPanel.element.querySelectorAll(
        ".section-body > .control-group",
      );
      assert.equal(controlGroups.length, 3);
      assert.equal(
        controlGroups[0].querySelectorAll(".sub-section > .setting-description").length,
        1,
      );
      assert.equal(
        controlGroups[0].querySelector(".sub-section > .setting-description").textContent,
        "description of bar group",
      );
    });
  });

  describe("settings validation", () => {
    beforeEach(() => {
      const config = {
        type: "object",
        properties: {
          minMax: {
            name: "minMax",
            title: "Min max",
            description: "The minMax setting",
            type: "integer",
            default: 10,
            minimum: 1,
            maximum: 100,
          },
          commaValueArray: {
            name: "commaValueArray",
            title: "Comma value in array",
            description: "An array with a comma value",
            type: "array",
            default: [],
          },
          numberArray: {
            name: "numberArray",
            title: "Number array",
            description: "An array of numbers",
            type: "array",
            items: { type: "integer" },
            default: [],
          },
        },
      };

      lumine.config.setSchema("foo", config);
      settingsPanel = new SettingsPanel({ namespace: "foo", includeTitle: false });
    });

    function enableSetting(name) {
      const toggle = settingsPanel.element.querySelector(
        `.scope-override-toggle[data-setting-key="foo.${name}"]`,
      );
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change"));
    }

    it("prevents setting a value below the minimum", () => {
      enableSetting("minMax");
      const minMaxEditor = settingsPanel.element.querySelector('[id="foo.minMax"]');
      minMaxEditor.getModel().setText("0");
      tick(minMaxEditor.getModel().getBuffer().getStoppedChangingDelay());
      assert.equal(minMaxEditor.getModel().getText(), "1");

      minMaxEditor.getModel().setText("-5");
      tick(minMaxEditor.getModel().getBuffer().getStoppedChangingDelay());
      assert.equal(minMaxEditor.getModel().getText(), "1");
    });

    it("prevents setting a value above the maximum", () => {
      enableSetting("minMax");
      const minMaxEditor = settingsPanel.element.querySelector('[id="foo.minMax"]');
      minMaxEditor.getModel().setText("1000");
      tick(minMaxEditor.getModel().getBuffer().getStoppedChangingDelay());
      assert.equal(minMaxEditor.getModel().getText(), "100");

      minMaxEditor.getModel().setText("10000");
      tick(minMaxEditor.getModel().getBuffer().getStoppedChangingDelay());
      assert.equal(minMaxEditor.getModel().getText(), "100");
    });

    it("prevents setting a value that cannot be coerced to the correct type", () => {
      enableSetting("minMax");
      const minMaxEditor = settingsPanel.element.querySelector('[id="foo.minMax"]');
      minMaxEditor.getModel().setText('"abcde"');
      tick(minMaxEditor.getModel().getBuffer().getStoppedChangingDelay());
      assert.equal(minMaxEditor.getModel().getText(), "10");

      minMaxEditor.getModel().setText("15");
      tick(minMaxEditor.getModel().getBuffer().getStoppedChangingDelay());
      assert.equal(minMaxEditor.getModel().getText(), "15");

      minMaxEditor.getModel().setText('"abcde"');
      tick(minMaxEditor.getModel().getBuffer().getStoppedChangingDelay());
      assert.equal(minMaxEditor.getModel().getText(), "15");
    });

    it("allows setting a valid scoped value", () => {
      scopeContext.set(".source.js");
      settingsPanel = new SettingsPanel({
        namespace: "foo",
        includeTitle: false,
      });
      const toggle = settingsPanel.element.querySelector(
        '.scope-override-toggle[data-setting-key="foo.minMax"]',
      );
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change"));
      settingsPanel.set("foo.minMax", 15);
      assert.equal(lumine.config.get("foo.minMax", { scope: ["source.js"] }), 15);
    });

    describe("commaValueArray", () => {
      it("leaves an empty array blank without a placeholder or empty tooltip", () => {
        const editor = settingsPanel.element.querySelector('[id="foo.commaValueArray"]');
        assert.equal(editor.getModel().getText(), "");
        assert.ok(!editor.getModel().getPlaceholderText());

        const tooltips = editorTooltips(editor);
        assert.equal(tooltips.length, 1);
        assert.equal(tooltips[0].options.title(), null);
      });

      it("comma in value is escaped", () => {
        enableSetting("commaValueArray");
        const commaValueArrayEditor = settingsPanel.element.querySelector(
          '[id="foo.commaValueArray"]',
        );
        commaValueArrayEditor.getModel().setText("1, \\,, 2");
        tick(commaValueArrayEditor.getModel().getBuffer().getStoppedChangingDelay());
        assert.deepEqual(lumine.config.get("foo.commaValueArray"), ["1", ",", "2"]);

        commaValueArrayEditor.getModel().setText("1\\, 2");
        tick(commaValueArrayEditor.getModel().getBuffer().getStoppedChangingDelay());
        assert.deepEqual(lumine.config.get("foo.commaValueArray"), ["1, 2"]);

        commaValueArrayEditor.getModel().setText("1\\,");
        tick(commaValueArrayEditor.getModel().getBuffer().getStoppedChangingDelay());
        assert.deepEqual(lumine.config.get("foo.commaValueArray"), ["1,"]);

        commaValueArrayEditor.getModel().setText("\\, 2");
        tick(commaValueArrayEditor.getModel().getBuffer().getStoppedChangingDelay());
        assert.deepEqual(lumine.config.get("foo.commaValueArray"), [", 2"]);
      });

      it("renders an escaped comma", () => {
        const commaValueArrayEditor = settingsPanel.element.querySelector(
          '[id="foo.commaValueArray"]',
        );
        lumine.config.set("foo.commaValueArray", ["3", ",", "4"]);
        tick(1000);
        assert.equal(commaValueArrayEditor.getModel().getText(), "3, \\,, 4");

        lumine.config.set("foo.commaValueArray", ["3, 4"]);
        tick(1000);
        assert.equal(commaValueArrayEditor.getModel().getText(), "3\\, 4");

        lumine.config.set("foo.commaValueArray", ["3,"]);
        tick(1000);
        assert.equal(commaValueArrayEditor.getModel().getText(), "3\\,");

        lumine.config.set("foo.commaValueArray", [", 4"]);
        tick(1000);
        assert.equal(commaValueArrayEditor.getModel().getText(), "\\, 4");
      });
    });

    describe("numberArray", () => {
      // The field is only rendered for an array it can round-trip, and it was
      // rendered for an empty one whatever the item type. So a setting whose
      // items coerce to numbers appeared until it had a value, then vanished
      // from the page and could no longer be edited or cleared.
      it("stays on the page once it holds numbers", () => {
        lumine.config.set("foo.numberArray", [2307, 7016]);
        settingsPanel = new SettingsPanel({ namespace: "foo", includeTitle: false });
        const editor = settingsPanel.element.querySelector('[id="foo.numberArray"]');
        assert.notEqual(editor, null);
        assert.equal(editor.getModel().getText(), "2307, 7016");
      });

      it("coerces what is typed back to numbers", () => {
        enableSetting("numberArray");
        const editor = settingsPanel.element.querySelector('[id="foo.numberArray"]');
        editor.getModel().setText("2307, 7016");
        tick(editor.getModel().getBuffer().getStoppedChangingDelay());
        assert.deepEqual(lumine.config.get("foo.numberArray"), [2307, 7016]);
      });
    });
  });

  describe("schema-less grouped settings", () => {
    beforeEach(() => {
      lumine.config.setSchema("schema-less-groups", { type: "object" });
      lumine.config.setDefaults("schema-less-groups", {
        codeLens: { enabled: false },
        semanticTokens: {},
      });
      settingsPanel = new SettingsPanel({
        namespace: "schema-less-groups",
        includeTitle: false,
      });
    });

    afterEach(() => settingsPanel.destroy());

    it("marks only the rendered leaves as scope-aware", () => {
      const objectGroup = settingsPanel.element.querySelector(
        '.control-group[data-setting-key="schema-less-groups.codeLens"]',
      );
      const leafGroup = settingsPanel.element.querySelector(
        '.control-group[data-setting-key="schema-less-groups.codeLens.enabled"]',
      );

      assert.ok(!objectGroup.classList.contains("scope-has-toggle"));
      assert.equal(objectGroup.querySelector(":scope > .scope-override-toggle"), null);
      assert.ok(leafGroup.classList.contains("scope-has-toggle"));
      assert.notEqual(leafGroup.querySelector(":scope > .scope-override-toggle"), null);
      assert.equal(
        settingsPanel.element.querySelector(
          '.control-group[data-setting-key="schema-less-groups.semanticTokens"]',
        ),
        null,
      );
    });
  });

  describe("known scope selectors", () => {
    it("offers separate settings scopes for Plain Text and None", (t) => {
      const getScopeSelectorsResult = [];
      t.mock.method(lumine.config, "getScopeSelectors", () => getScopeSelectorsResult);
      const getGrammarsResult = [lumine.grammars.nullGrammar, { scopeName: "text.plain" }];
      t.mock.method(lumine.grammars, "getGrammars", () => getGrammarsResult);

      const panel = Object.create(SettingsPanel.prototype);
      assert.ok(panel.getKnownScopeSelectors().includes(".text.plain"));
      assert.ok(panel.getKnownScopeSelectors().includes(".text.plain.null-grammar"));
      assert.equal(
        panel.getKnownScopeSelectors().filter((selector) => selector === ".text.plain.null-grammar")
          .length,
        1,
      );
    });
  });

  describe("scope context transitions", () => {
    beforeEach(() => {
      lumine.config.setSchema("scope-transition", {
        type: "object",
        properties: {
          enabled: {
            type: "boolean",
            default: true,
            scopeResolution: "grammar",
          },
          tabLength: {
            type: "integer",
            default: 2,
            scopeResolution: "grammar",
          },
        },
      });
      lumine.config.setScopedDefaultsFromSchema("scope-transition.enabled", {
        scopes: {
          ".source.js": { default: false },
        },
      });
      lumine.config.setScopedDefaultsFromSchema("scope-transition.tabLength", {
        scopes: {
          ".source.js": { default: 4 },
        },
      });
      settingsPanel = new SettingsPanel({
        namespace: "scope-transition",
        includeTitle: false,
      });
    });

    afterEach(() => settingsPanel.destroy());

    it("switches between Default and a scope without rebuilding the panel", () => {
      const container = settingsPanel.element.querySelector(".section-container");
      const group = settingsPanel.element.querySelector(
        '.control-group[data-setting-key="scope-transition.enabled"]',
      );
      const value = settingsPanel.element.querySelector('[id="scope-transition.enabled"]');
      const toggle = group.querySelector(".scope-override-toggle");
      const tabLengthElement = settingsPanel.element.querySelector(
        '[id="scope-transition.tabLength"]',
      );
      const tabLengthEditor = tabLengthElement.getModel();
      const tabLengthTooltip = editorTooltips(tabLengthElement)[0];
      const toggleTooltip = lumine.tooltips.findTooltips(toggle)[0];
      const pickerElement = settingsPanel.element.querySelector(".settings-scope-editor");
      const picker = PredefinedValuesEditor.forElement(pickerElement);
      const pickerModel = picker.editor;

      assert.equal(toggle.hidden, false);
      assert.equal(toggle.checked, false);
      assert.ok(toggle.classList.contains("scope-resolution-grammar"));
      assert.ok(toggle.dataset.tooltip.includes("Per grammar"));
      assert.equal(toggleTooltip.options.title, toggle.dataset.tooltip);
      assert.equal(value.checked, true);
      assert.equal(value.disabled, true);
      assert.equal(tabLengthEditor.getText(), "2");
      assert.equal(tabLengthEditor.isReadOnly(), true);
      assert.equal(tabLengthTooltip.options.title(), "Default: 2");

      picker.setText(".source.js");
      lumine.commands.dispatch(picker.editor.element, "core:confirm");

      assert.equal(scopeContext.get(), ".source.js");
      assert.equal(settingsPanel.element.querySelector(".section-container"), container);
      assert.equal(settingsPanel.element.querySelector(".settings-scope-editor"), pickerElement);
      assert.equal(picker.editor, pickerModel);
      assert.equal(pickerModel.isDestroyed(), false);
      assert.equal(
        settingsPanel.element.querySelector(
          '.control-group[data-setting-key="scope-transition.enabled"]',
        ),
        group,
      );
      assert.equal(settingsPanel.element.querySelector('[id="scope-transition.enabled"]'), value);
      assert.equal(
        settingsPanel.element.querySelector('[id="scope-transition.tabLength"]'),
        tabLengthElement,
      );
      assert.equal(toggle.hidden, false);
      assert.equal(toggle.checked, false);
      assert.ok(group.classList.contains("scope-inherited"));
      assert.equal(value.checked, false);
      assert.equal(value.disabled, true);
      assert.equal(tabLengthEditor.getText(), "4");
      assert.equal(tabLengthEditor.isReadOnly(), true);
      assert.equal(tabLengthTooltip.options.title(), "Inherited: 4");

      picker.setText("*");
      lumine.commands.dispatch(picker.editor.element, "core:confirm");

      assert.equal(scopeContext.get(), null);
      assert.equal(picker.getText(), "");
      assert.equal(settingsPanel.element.querySelector(".section-container"), container);
      assert.equal(settingsPanel.element.querySelector(".settings-scope-editor"), pickerElement);
      assert.equal(settingsPanel.element.querySelector('[id="scope-transition.enabled"]'), value);
      assert.equal(toggle.hidden, false);
      assert.equal(toggle.checked, false);
      assert.ok(group.classList.contains("scope-inherited"));
      assert.equal(value.checked, true);
      assert.equal(value.disabled, true);
      assert.equal(
        settingsPanel.element.querySelector('[id="scope-transition.tabLength"]'),
        tabLengthElement,
      );
      assert.equal(tabLengthEditor.getText(), "2");
      assert.equal(tabLengthEditor.isReadOnly(), true);
      assert.equal(tabLengthTooltip.options.title(), "Default: 2");
    });

    it("does not bind the scope picker as a setting control", () => {
      const picker = PredefinedValuesEditor.forElement(
        settingsPanel.element.querySelector(".settings-scope-editor"),
      );
      const generatedKey = picker.button.id;

      assert.match(generatedKey, /^lumine-select-box-\d+$/);
      assert.equal(picker.button.title, "Default");
      assert.equal(lumine.tooltips.findTooltips(picker.button).length, 0);

      picker.setValues([
        { value: "", label: "Default" },
        { value: ".source.js", label: ".source.js" },
      ]);
      picker.select.setValue(".source.js", { emit: true });

      assert.equal(scopeContext.get(), ".source.js");
      assert.equal(
        lumine.config.inspect(generatedKey, { scopeSelector: ".source.js" }).hasOverride,
        false,
      );
    });
  });

  describe("scope overrides", () => {
    beforeEach(() => {
      lumine.config.setSchema("scope-test", {
        type: "object",
        properties: {
          enabled: {
            type: "boolean",
            default: true,
            scopeResolution: "grammar",
          },
        },
      });
      scopeContext.set(".source.js");
      settingsPanel = new SettingsPanel({ namespace: "scope-test", includeTitle: false });
    });

    afterEach(() => settingsPanel.destroy());

    it("shows inheritance and creates or removes an exact override", () => {
      let toggle = settingsPanel.element.querySelector(".scope-override-toggle");
      let value = settingsPanel.element.querySelector('[id="scope-test.enabled"]');
      const originalToggle = toggle;
      const originalValue = value;
      assert.equal(toggle.checked, false);
      assert.ok(toggle.classList.contains("scope-resolution-grammar"));
      assert.ok(toggle.dataset.tooltip.includes("Per grammar"));
      assert.equal(value.disabled, true);
      assert.ok(!settingsPanel.element.textContent.includes("Override in"));
      assert.ok(toggle.nextElementSibling.classList.contains("controls"));
      assert.equal(toggle.parentElement.style.getPropertyValue("--scope-indent"), "0px");

      toggle.checked = true;
      toggle.dispatchEvent(new Event("change"));
      assert.partialDeepStrictEqual(
        lumine.config.inspect("scope-test.enabled", { scopeSelector: ".source.js" }),
        { hasOverride: true, overrideValue: true },
      );

      toggle = settingsPanel.element.querySelector(".scope-override-toggle");
      value = settingsPanel.element.querySelector('[id="scope-test.enabled"]');
      assert.equal(toggle, originalToggle);
      assert.equal(value, originalValue);
      assert.equal(toggle.checked, true);
      assert.equal(value.disabled, false);

      toggle.checked = false;
      toggle.dispatchEvent(new Event("change"));
      assert.equal(
        lumine.config.inspect("scope-test.enabled", { scopeSelector: ".source.js" }).hasOverride,
        false,
      );
    });
  });

  it("shows inherited Ignored Names as read-only text in both targets", () => {
    const name = "core.ignoredNames";
    lumine.config.set(name, undefined);
    settingsPanel = new SettingsPanel({ namespace: "core" });
    const element = settingsPanel.element.querySelector('[id="core.ignoredNames"]');
    const editor = element.getModel();
    const [tooltip] = editorTooltips(element);
    assert.equal(editor.getText(), lumine.config.getSchema(name).default.join(", "));
    assert.ok(!editor.getPlaceholderText());
    assert.equal(editor.isReadOnly(), true);

    lumine.config.set(name, [".git", "*.dwl", "tmp,cache"]);
    const globalText = editor.getText();
    assert.equal(globalText, ".git, *.dwl, tmp\\,cache");

    scopeContext.setTarget("window");
    assert.equal(editor.getText(), globalText);
    assert.ok(!editor.getPlaceholderText());
    assert.equal(editor.isReadOnly(), true);
    assert.equal(tooltip.getTitle(), `Global: ${globalText}`);
    lumine.config.set(name, ["*.log"]);
    assert.equal(editor.getText(), "*.log");
    assert.equal(lumine.config.inspect(name, { local: true }).hasOverride, false);
  });

  describe("window-local settings", () => {
    const namespace = "window-settings";
    const key = (name) => `${namespace}.${name}`;
    const groupFor = (name) =>
      settingsPanel.element.querySelector(`.control-group[data-setting-key="${key(name)}"]`);
    const editorFor = (name) =>
      settingsPanel.element.querySelector(`[id="${key(name)}"]`).getModel();
    const toggleFor = (name) => groupFor(name).querySelector(":scope > .scope-override-toggle");
    const setOverride = (name, checked) => {
      const toggle = toggleFor(name);
      toggle.checked = checked;
      toggle.dispatchEvent(new Event("change"));
    };

    beforeEach(() => {
      lumine.config.resetUserSettings({});
      lumine.config.setSchema(namespace, {
        type: "object",
        properties: {
          enabled: { type: "boolean", default: true, scopeResolution: "grammar" },
          size: { type: "integer", default: 12, minimum: 1, maximum: 100 },
          names: { type: "array", items: { type: "string" }, default: ["one"] },
          choice: { type: "string", enum: ["one", "two"], default: "one" },
          radio: { type: "string", enum: ["one", "two"], radio: true, default: "one" },
          color: { type: "color", default: "#010203" },
          globalOnly: { type: "string", allowLocal: false, default: "global" },
          nested: {
            type: "object",
            allowLocal: false,
            properties: { value: { type: "string", default: "nested" } },
          },
        },
      });
      settingsPanel = new SettingsPanel({ namespace, includeTitle: false });
    });

    it("activates a base default and resets only that entry, keeping language settings intact", () => {
      globalThis.attachToDOM(settingsPanel.element);
      const language = { scopeSelector: ".source.python" };
      lumine.config.set(key("size"), 16, language);
      lumine.config.set(key("size"), 20, { ...language, local: true });
      const size = editorFor("size");
      assert.equal(size.isReadOnly(), true);
      toggleFor("size").click();
      assert.equal(size.isReadOnly(), false);
      assert.equal(size.getText(), "12");
      assert.equal(lumine.config.inspect(key("size")).overrideValue, 12);
      settingsPanel.reload();
      assert.equal(toggleFor("size").checked, true);
      toggleFor("size").click();
      assert.equal(lumine.config.inspect(key("size")).hasOverride, false);
      assert.equal(editorFor("size").getText(), "12");
      assert.equal(editorFor("size").isReadOnly(), true);
      assert.equal(lumine.config.inspect(key("size"), language).overrideValue, 16);
      assert.equal(
        lumine.config.inspect(key("size"), { ...language, local: true }).overrideValue,
        20,
      );
    });

    it("stores empty strings and arrays without switching off the override", () => {
      for (const [name, empty] of [
        ["nested.value", ""],
        ["names", []],
      ]) {
        setOverride(name, true);
        const editor = editorFor(name);
        editor.setText("");
        settingsPanel.flushPendingChanges();
        assert.deepEqual(lumine.config.inspect(key(name)).overrideValue, empty);
        assert.ok(!editor.getPlaceholderText());
        assert.equal(toggleFor(name).checked, true);
      }
    });

    it("switches editing targets without writing or replacing controls", (t) => {
      const sizeEditor = editorFor("size");
      const target = settingsPanel.element.querySelector(".settings-local-toggle");
      t.mock.method(lumine.config, "set");
      t.mock.method(lumine.config, "unset");

      assert.equal(target.tagName, "BUTTON");
      assert.equal(target.textContent, "Local");
      assert.equal(target.getAttribute("aria-pressed"), "false");
      assert.ok(!target.classList.contains("selected"));
      assert.ok(target.nextElementSibling.classList.contains("settings-scope-editor"));
      assert.equal(target.getAttribute("title") || "", "");
      const tooltips = lumine.tooltips.findTooltips(target);
      assert.equal(tooltips.length, 1);
      assert.ok(tooltips[0].options.title.includes("until reload or close"));
      assert.ok(tooltips[0].options.title.includes("global settings"));
      assert.equal(tooltips[0].options.trigger, "hover");
      assert.ok(tooltips[0].options.delay.show > 0);
      assert.equal(settingsPanel.element.querySelector(".settings-target-description"), null);
      assert.ok(!settingsPanel.element.textContent.includes("Apply to"));
      target.click();
      assert.equal(target.getAttribute("aria-pressed"), "true");
      assert.ok(target.classList.contains("selected"));
      assert.equal(scopeContext.getTarget(), "window");
      assert.equal(toggleFor("size").hidden, false);
      assert.equal(toggleFor("size").checked, false);
      assert.equal(sizeEditor.isReadOnly(), true);
      target.click();
      assert.equal(scopeContext.getTarget(), "global");
      assert.equal(target.getAttribute("aria-pressed"), "false");
      assert.ok(!target.classList.contains("selected"));
      tick(sizeEditor.getBuffer().getStoppedChangingDelay());

      assert.equal(editorFor("size"), sizeEditor);
      assert.equal(settingsPanel.element.querySelector(".settings-local-toggle"), target);
      assert.equal(sizeEditor.isReadOnly(), true);
      assert.equal(toggleFor("size").hidden, false);
      assert.equal(lumine.config.set.mock.callCount(), 0);
      assert.equal(lumine.config.unset.mock.callCount(), 0);
      settingsPanel.destroy();
      settingsPanel = null;
      assert.equal(lumine.tooltips.findTooltips(target).length, 0);
    });

    it("uses explicit override presence and reveals the latest global value when unchecked", () => {
      lumine.config.set(key("size"), 24);
      scopeContext.setTarget("window");
      assert.equal(editorFor("size").getText(), "24");
      assert.equal(editorFor("size").isReadOnly(), true);
      setOverride("size", true);
      assert.equal(toggleFor("size").checked, true);
      assert.equal(editorFor("size").getText(), "24");
      assert.equal(settingsPanel.isDefault(key("size")), false);

      lumine.config.resetUserSettings({ "*": { [namespace]: { size: 30 } } });
      assert.equal(lumine.config.get(key("size")), 24);
      setOverride("size", false);
      assert.equal(lumine.config.get(key("size")), 30);
      assert.equal(toggleFor("size").checked, false);
      assert.equal(editorFor("size").getText(), "30");
      assert.equal(editorFor("size").isReadOnly(), true);
    });

    it("shows original global values and clears the matching local override on a global write", () => {
      lumine.config.set(key("size"), 24);
      lumine.config.set(key("size"), 40, { local: true });
      assert.equal(editorFor("size").getText(), "24");
      assert.equal(groupFor("size").querySelector(".setting-local-override"), null);
      settingsPanel.set(key("size"), 28);
      assert.equal(lumine.config.get(key("size")), 28);
      assert.equal(lumine.config.inspect(key("size"), { local: true }).hasOverride, false);
      assert.equal(editorFor("size").getText(), "28");
    });

    it("keeps local base and scoped overrides separate from global scoped declarations", () => {
      lumine.config.set(key("size"), 16, { scopeSelector: ".source.js" });
      lumine.config.set(key("size"), 20, { local: true });
      scopeContext.setTarget("window");
      scopeContext.set(".source.js");
      assert.equal(toggleFor("size").checked, false);
      assert.equal(editorFor("size").getText(), "16");
      const [tooltip] = editorTooltips(editorFor("size").element);
      assert.equal(tooltip.getTitle(), "Inherited: 16");
      setOverride("size", true);
      settingsPanel.set(key("size"), 32);
      lumine.config.set(key("size"), 36, { local: true, scopeSelector: ".source.python" });
      setOverride("size", false);

      assert.equal(lumine.config.get(key("size"), { scope: ["source.js"] }), 16);
      assert.equal(lumine.config.get(key("size"), { scope: ["source.python"] }), 36);
      assert.equal(lumine.config.get(key("size")), 20);
      scopeContext.set(".source.css");
      assert.equal(editorFor("size").getText(), "20");
      assert.equal(tooltip.getTitle(), "Inherited: 20");
      assert.equal(
        lumine.config.inspect(key("size"), { scopeSelector: ".source.js", local: false })
          .overrideValue,
        16,
      );
    });

    it("keeps project precedence while displaying the editable local value", () => {
      lumine.project.replace({ originPath: "TEST", config: { [namespace]: { size: 50 } } });
      scopeContext.setTarget("window");
      setOverride("size", true);
      settingsPanel.set(key("size"), 20);
      assert.equal(lumine.config.get(key("size")), 50);
      assert.equal(editorFor("size").getText(), "20");
      assert.equal(
        groupFor("size").querySelector(".setting-override-warning").style.display,
        "block",
      );
    });

    it("shows only exact project overrides, including false and empty nested settings", () => {
      const warning = (name) =>
        groupFor(name).querySelector(".setting-override-warning").style.display;
      lumine.config.clearProjectSettings();
      settingsPanel.reload();
      assert.equal(warning("enabled"), "none");
      assert.equal(warning("nested.value"), "none");
      lumine.config.resetProjectSettings(
        {
          "*": { [namespace]: { enabled: false, nested: { value: "" } } },
          ".source.js": { [namespace]: { size: 31 } },
        },
        "project-settings",
      );
      settingsPanel.reload();
      assert.equal(warning("enabled"), "block");
      assert.equal(warning("nested.value"), "block");
      assert.equal(warning("size"), "none");
      assert.equal(settingsPanel.isDefault(key("enabled")), true);
      for (const target of ["global", "window"]) {
        scopeContext.setTarget(target);
        scopeContext.set(".source.js");
        assert.equal(warning("size"), "block");
        assert.equal(warning("enabled"), "none");
        scopeContext.set(".source.python");
        assert.equal(warning("size"), "none");
      }
      lumine.config.clearProjectSettings();
      scopeContext.set(null);
      assert.equal(warning("nested.value"), "none");
      assert.equal(warning("enabled"), "none");
    });

    it("recognizes explicit overrides even when nested color values match defaults", (t) => {
      const color = lumine.config.get(key("color"));
      assert.ok(color.isEqual("#010203"));
      const inspect = lumine.config.inspect.bind(lumine.config);
      let serialized = "#010203";
      t.mock.method(lumine.config, "inspect", (name, options) => {
        const state = inspect(name, options);
        if (name !== key("nested")) return state;
        return {
          ...state,
          hasOverride: true,
          editableInheritedValue: { palette: [color] },
          overrideValue: { palette: [serialized] },
        };
      });
      assert.equal(settingsPanel.isDefault(key("nested")), false);
      serialized = "#020304";
      assert.equal(settingsPanel.isDefault(key("nested")), false);
      serialized = "#010203";
      scopeContext.set(".source.js");
      assert.equal(settingsPanel.isDefault(key("nested")), false);
      scopeContext.set(null);
      scopeContext.setTarget("window");
      assert.equal(settingsPanel.isDefault(key("nested")), false);
    });

    it("targets checkbox, enum, radio and array writes to this window", () => {
      scopeContext.setTarget("window");
      for (const name of ["enabled", "choice", "radio", "names"]) setOverride(name, true);
      const checkbox = settingsPanel.element.querySelector(`[id="${key("enabled")}"]`);
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event("change"));
      selectBoxForElement(settingsPanel.element.querySelector(`[id="${key("choice")}"]`)).setValue(
        "two",
        { emit: true },
      );
      const radio = settingsPanel.element.querySelector(
        `input[name="${key("radio")}"][value="two"]`,
      );
      radio.checked = true;
      radio.dispatchEvent(new Event("change"));
      assert.equal(lumine.tooltips.findTooltips(radio)[0].getTitle(), "Global: one");
      const names = editorFor("names");
      names.setText("two, three");
      tick(names.getBuffer().getStoppedChangingDelay());

      assert.equal(lumine.config.inspect(key("enabled"), { local: true }).overrideValue, false);
      assert.equal(lumine.config.inspect(key("choice"), { local: true }).overrideValue, "two");
      assert.equal(lumine.config.inspect(key("radio"), { local: true }).overrideValue, "two");
      assert.deepEqual(lumine.config.inspect(key("names"), { local: true }).overrideValue, [
        "two",
        "three",
      ]);
      for (const name of ["enabled", "choice", "radio", "names"]) {
        assert.equal(lumine.config.inspect(key(name), { local: false }).hasOverride, false);
      }
    });

    it("explains global-only settings on the icon, including parent restrictions", () => {
      lumine.config.set(key("nested.value"), "saved");
      scopeContext.setTarget("window");
      assert.equal(editorFor("nested.value").getText(), "saved");
      assert.equal(groupFor("nested").querySelector(":scope > .setting-local-unavailable"), null);
      for (const name of ["globalOnly", "nested.value"]) {
        assert.equal(editorFor(name).isReadOnly(), true);
        assert.equal(toggleFor(name).disabled, true);
        const icon = groupFor(name).querySelector(".setting-local-unavailable");
        assert.equal(icon.hidden, false);
        assert.equal(icon.textContent, "");
        assert.equal(icon.getAttribute("role"), "img");
        const reason = "This setting can only be changed globally.";
        assert.ok(icon.getAttribute("aria-label").includes(reason));
        assert.equal(lumine.tooltips.findTooltips(icon)[0].getTitle(), reason);
      }
      scopeContext.setTarget("global");
      assert.equal(toggleFor("globalOnly").disabled, false);
      assert.equal(editorFor("globalOnly").isReadOnly(), true);
      setOverride("globalOnly", true);
      assert.equal(editorFor("globalOnly").isReadOnly(), false);
      assert.equal(groupFor("globalOnly").querySelector(".setting-local-unavailable").hidden, true);
    });

    it("flushes a pending mini-editor edit to its original target before a target change", (t) => {
      setOverride("size", true);
      const size = editorFor("size");
      size.setText("27");
      t.mock.method(lumine.config, "set");
      scopeContext.setTarget("window");
      assert.equal(lumine.config.inspect(key("size"), { local: false }).overrideValue, 27);
      assert.equal(lumine.config.inspect(key("size"), { local: true }).hasOverride, false);
      tick(size.getBuffer().getStoppedChangingDelay());
      assert.equal(lumine.config.set.mock.callCount(), 1);
    });

    it("captures both target and selector for a pending mini-editor edit", () => {
      scopeContext.setTarget("window");
      scopeContext.set(".source.js");
      setOverride("size", true);
      const size = editorFor("size");
      size.setText("35");
      scopeContext.set(".source.python");
      scopeContext.setTarget("global");
      tick(size.getBuffer().getStoppedChangingDelay());
      assert.equal(
        lumine.config.inspect(key("size"), { local: true, scopeSelector: ".source.js" })
          .overrideValue,
        35,
      );
      assert.equal(
        lumine.config.inspect(key("size"), { local: true, scopeSelector: ".source.python" })
          .hasOverride,
        false,
      );
      assert.equal(
        lumine.config.inspect(key("size"), { local: false, scopeSelector: ".source.js" })
          .hasOverride,
        false,
      );
    });

    it("captures both target and selector for a debounced color edit", () => {
      scopeContext.setTarget("window");
      scopeContext.set(".source.js");
      setOverride("color", true);
      const color = settingsPanel.element.querySelector(`[id="${key("color")}"]`);
      color.value = "#abcdef";
      color.dispatchEvent(new Event("change"));
      scopeContext.setTarget("global");
      scopeContext.set(".source.python");
      tick(100);
      assert.equal(
        lumine.config
          .inspect(key("color"), { local: true, scopeSelector: ".source.js" })
          .overrideValue.toHexString(),
        "#abcdef",
      );
      assert.equal(
        lumine.config.inspect(key("color"), { local: false, scopeSelector: ".source.js" })
          .hasOverride,
        false,
      );
    });

    for (const { target, selector } of [
      { target: "global", selector: null },
      { target: "window", selector: null },
      { target: "window", selector: ".source.js" },
      { target: "global", selector: ".source.js" },
    ]) {
      it(`does not recreate a removed ${target} ${selector || "base"} override after a pending mini-editor edit`, () => {
        scopeContext.setTarget(target);
        scopeContext.set(selector);
        setOverride("size", true);
        const size = editorFor("size");
        size.setText("35");
        setOverride("size", false);
        const options = { local: target === "window", scopeSelector: selector };

        assert.equal(lumine.config.inspect(key("size"), options).hasOverride, false);
        tick(size.getBuffer().getStoppedChangingDelay());
        assert.equal(lumine.config.inspect(key("size"), options).hasOverride, false);
        assert.equal(toggleFor("size").checked, false);
        assert.equal(size.isReadOnly(), true);
      });

      it(`does not recreate a removed ${target} ${selector || "base"} override after a pending color edit`, () => {
        scopeContext.setTarget(target);
        scopeContext.set(selector);
        setOverride("color", true);
        const color = settingsPanel.element.querySelector(`[id="${key("color")}"]`);
        color.value = "#abcdef";
        color.dispatchEvent(new Event("change"));
        setOverride("color", false);
        const options = { local: target === "window", scopeSelector: selector };

        assert.equal(lumine.config.inspect(key("color"), options).hasOverride, false);
        tick(100);
        assert.equal(lumine.config.inspect(key("color"), options).hasOverride, false);
        assert.equal(toggleFor("color").checked, false);
        assert.equal(color.disabled, true);
      });
    }

    it("does not write when inherited mini-editor values receive focus or blur", (t) => {
      const size = editorFor("size");
      t.mock.method(lumine.config, "set");
      size.element.dispatchEvent(new Event("focus"));
      tick(size.getBuffer().getStoppedChangingDelay());
      size.element.dispatchEvent(new Event("blur"));
      tick(size.getBuffer().getStoppedChangingDelay());
      scopeContext.setTarget("window");
      scopeContext.setTarget("global");
      tick(size.getBuffer().getStoppedChangingDelay());
      assert.equal(lumine.config.set.mock.callCount(), 0);
    });

    it("retains local overrides when the settings panel is destroyed", () => {
      lumine.config.set(key("size"), 42, { local: true });
      settingsPanel.destroy();
      settingsPanel = null;
      assert.equal(lumine.config.get(key("size")), 42);
    });
  });
});
