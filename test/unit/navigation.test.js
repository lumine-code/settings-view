const { it } = require("node:test");
const assert = require("node:assert/strict");
const { panels, routes, destination } = require("../../lib/navigation");

it("routes current labels and saved paths to the same panels", () => {
  for (const [route, id] of [
    ["general", "Core"],
    ["core", "Core"],
    ["themes", "Themes"],
    ["appearance", "Themes"],
    ["updates", "Update"],
    ["update", "Update"],
    ["uri-handling", "System"],
    ["system", "System"],
  ]) {
    assert.equal(routes.get(route), id);
  }
});

it("keeps every explicitly grouped key in a single chapter", () => {
  for (const { chapters, namespace } of panels) {
    if (!chapters) continue;
    const keys = new Set();
    for (const [label, ...names] of chapters) {
      assert.ok(label && names.length);
      for (const name of names) {
        const path = namespace + "." + name;
        assert.ok(!keys.has(path), path);
        keys.add(path);
        assert.equal(destination(path).panel.namespace, namespace);
      }
    }
  }
});

it("uses the special destinations for integrations, packages and appearance", () => {
  for (const [key, panel, uri] of [
    ["core.uriHandlerRegistration", "System", "uri-handling"],
    ["core.disabledPackages", "Packages", "packages"],
    ["theme.light", "Themes", "themes"],
    ["theme.accentSource", "Themes", "themes"],
    ["core.themes", "Themes", "themes"],
    ["editor.tabLength", "Editor", "editor"],
    ["test-package.options.flag", undefined, "packages/test-package"],
  ]) {
    const target = destination(key);
    assert.equal(target.panel?.id, panel);
    assert.equal(target.uri, "lumine://config/" + uri);
  }
});
