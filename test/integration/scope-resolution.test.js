const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  scopeResolutionDetailsForKeyPath,
  scopeResolutionForKeyPath,
} = require("../../lib/settings/scope-resolution");

describe("setting scope resolution", () => {
  beforeEach(() => {
    lumine.config.setSchema("resolution-test", {
      type: "object",
      properties: {
        globalValue: { type: "boolean", default: true },
        grammarValue: { type: "boolean", default: true, scopeResolution: "grammar" },
        syntaxGroup: {
          type: "object",
          scopeResolution: "syntax",
          properties: {
            nestedValue: { type: "string", default: "value" },
          },
        },
      },
    });
  });

  it("inherits the nearest declared resolution", () => {
    assert.equal(scopeResolutionForKeyPath("resolution-test.globalValue"), "base");
    assert.equal(scopeResolutionForKeyPath("resolution-test.grammarValue"), "grammar");
    assert.equal(scopeResolutionForKeyPath("resolution-test.syntaxGroup.nestedValue"), "syntax");
    assert.equal(scopeResolutionForKeyPath("resolution-test.globalValue"), "base");
  });

  it("describes the color and tooltip contract", () => {
    const details = scopeResolutionDetailsForKeyPath("resolution-test.grammarValue");
    assert.equal(details.resolution, "grammar");
    assert.equal(details.label, "Per grammar");
    assert.ok(details.tooltip.includes("grammar scope"));
  });
});
