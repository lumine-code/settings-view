const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { ipcRenderer } = require("electron");

describe("Settings card hover", () => {
  let host, sheets, card, dock;

  beforeEach(() => {
    sheets = [
      "docks",
      "package-card",
      "search-results-card",
      "settings-view",
      "ui-contract",
      "variables",
    ].map((name) =>
      lumine.themes.requireStylesheet(
        path.join(__dirname, "../../spec", "../styles", name + ".css"),
      ),
    );
    host = document.createElement("div");
    host.className = "settings-view pane-item";
    host.style.cssText = "position:fixed;left:40px;top:80px;width:280px;height:80px;z-index:100000";
    card = document.createElement("div");
    card.style.cssText = "width:200px;height:52px";
    host.appendChild(card);
    globalThis.attachToDOM(host);
  });

  afterEach(async () => {
    host.remove();
    dock?.remove();
    dock = null;
    for (const sheet of sheets) sheet.dispose();
    await move(false);
  });

  async function move(over) {
    await ipcRenderer.invoke("lumine:window", "sendInputEvent", {
      type: "mouseMove",
      x: over ? 80 : 5,
      y: over ? 100 : 5,
    });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }

  // Compare rendered channels even when Chromium serializes one color as
  // HSL and another as color(srgb ...).
  function shade() {
    const context = document.createElement("canvas").getContext("2d");
    context.fillStyle = getComputedStyle(card).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[0];
  }

  for (const [mode, panel, text] of [
    ["light", "#f8f8f8", "#3b3b3b"],
    ["dark", "#181818", "#cccccc"],
  ]) {
    it(`highlights navigable cards in a ${mode} theme and restores their backgrounds`, async () => {
      host.style.setProperty("--tool-panel-background-color", panel);
      host.style.setProperty("--base-background-color", panel);
      host.style.setProperty("--text-color", text);
      for (const type of ["package-card", "package-card disabled", "search-result"]) {
        card.className = type;
        await move(false);
        const idle = shade();
        await move(true);
        assert.equal(card.matches(":hover"), true, type);
        const delta = (shade() - idle) * (mode === "dark" ? 1 : -1);
        assert.ok(delta > 0, type);
        await move(false);
        assert.equal(shade(), idle, type);
      }
    });
  }

  it("highlights a docked package when both panel colors are identical", async () => {
    dock = document.createElement("lumine-dock");
    dock.className = "left";
    dock.style.display = "contents";
    host.replaceWith(dock);
    dock.appendChild(host);
    host.style.setProperty("--tool-panel-background-color", "#181818");
    host.style.setProperty("--base-background-color", "#181818");
    host.style.setProperty("--text-color", "#cccccc");
    card.className = "package-card";
    await move(false);
    const idle = shade();
    await move(true);
    assert.equal(card.matches(":hover"), true);
    assert.ok(shade() > idle);
  });

  it("keeps the non-navigable package detail header still", async () => {
    const details = document.createElement("div");
    details.className = "package-detail";
    host.appendChild(details);
    details.appendChild(card);
    card.className = "package-card";
    await move(false);
    const idle = shade();
    await move(true);
    assert.equal(card.matches(":hover"), true);
    assert.equal(shade(), idle);
  });
});
