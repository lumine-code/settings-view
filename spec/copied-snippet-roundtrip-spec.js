const path = require("node:path");
const { Disposable } = require("lumine");

describe("Snippet Copy serialization", () => {
  const directory = path.join(__dirname, "fixtures", "language-test");
  let view, entry, extension;

  beforeEach(async () => {
    jasmine.useRealClock();
    for (const method of ["openPath", "openExternal", "openApplication", "showItemInFolder"])
      spyOn(lumine.shell, method).and.returnValue(Promise.resolve());
    spyOn(lumine.application, "openWindow").and.returnValue(Promise.resolve());
    spyOn(lumine.clipboard, "write");
    extension = ".json";
    entry = { name: "Fraction", selector: ".source.latex", prefix: "frac", body: "fraction" };
    const pack = await lumine.packages.activatePackage("settings-view");
    const PackageSnippetsView = require(path.join(pack.path, "lib", "package-snippets-view"));
    const service = {
      bundledSnippetsLoaded: () => true,
      onDidLoadSnippets: () => new Disposable(),
      getUserSnippetsPath: () => path.join(directory, `snippets${extension}`),
      getUnparsedSnippets: () => [
        {
          name: path.join(directory, "snippets", "main.json"),
          properties: { snippets: { owned: entry } },
        },
      ],
    };
    view = new PackageSnippetsView(
      { name: "owned-snippet-copy", path: directory },
      {
        observe(callback) {
          callback(service);
          return new Disposable();
        },
      },
    );
    jasmine.attachToDOM(view.element);
    await conditionPromise(
      () => view.element.querySelector(".snippet-copy-btn"),
      "rendered native snippet Copy button",
    );
  });

  afterEach(() => view?.destroy());

  async function copy() {
    view.updateSnippetsView();
    await conditionPromise(
      () => view.element.querySelector(".snippet-copy-btn"),
      "current Copy button",
    );
    view.element.querySelector(".snippet-copy-btn").click();
    expect(lumine.clipboard.write).toHaveBeenCalledTimes(1);
    const text = lumine.clipboard.write.calls.mostRecent().args[0];
    return extension === ".cson"
      ? require("@lumine-code/season").parse(text)
      : JSON.parse(`{${text}}`);
  }

  function expected() {
    return {
      [entry.selector]: {
        [entry.name]: {
          ...(entry.prefix ? { prefix: entry.prefix } : {}),
          ...(entry.command ? { command: entry.command } : {}),
          body: entry.body,
        },
      },
    };
  }

  it("copies an ordinary triggered snippet as a valid JSON property fragment", async () => {
    expect(await copy()).toEqual(expected());
  });

  it("preserves literal backslashes, quotes, tabs and names in JSON", async () => {
    entry = {
      name: "quote's \\\" name",
      selector: ".source.latex",
      prefix: '\\frac"',
      command: "insert\\snippet",
      body: '\\frac{${1:x}}{${2:y}}\n\t"quoted"',
    };
    expect(await copy()).toEqual(expected());
  });

  it("preserves literal backslashes and quoted fields in CSON", async () => {
    extension = ".cson";
    entry = {
      name: "quote's \\ name",
      selector: ".source.latex",
      prefix: "\\frac'",
      command: "insert'snippet",
      body: "\\frac{${1:x}}{${2:y}}\n\t'quoted'",
    };
    expect(await copy()).toEqual(expected());
  });
});
