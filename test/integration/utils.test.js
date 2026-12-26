const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const {
  openExternal,
  ownerFromRepository,
  repoUrlFromRepository,
  packageOrigin,
  packageCoordinate,
  packagePanelKey,
} = require("../../lib/utils");

describe("Utils", () => {
  describe("openExternal", () => {
    it("reports rejected metadata links without an unhandled promise", async (t) => {
      const error = new Error("unsupported protocol");
      const openExternalFailure = error;
      t.mock.method(lumine.shell, "openExternal", () => Promise.reject(openExternalFailure));
      t.mock.method(lumine.notifications, "addWarning", () => {});

      assert.equal(await openExternal("error: bad response"), false);
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          lumine.notifications.addWarning.mock.calls,
          ["Unable to open the external link.", { detail: error.message, dismissable: true }],
        ),
      );
    });
  });

  describe("ownerFromRepository", () => {
    it("handles a long github url", () => {
      const owner = ownerFromRepository("http://github.com/omgwow/some-package");
      assert.equal(owner, "omgwow");
    });

    it("handles a short github url", () => {
      const owner = ownerFromRepository("omgwow/some-package");
      assert.equal(owner, "omgwow");
    });
  });

  describe("repoUrlFromRepository", () => {
    it("returns a full GitHub URL for a shorthand so it opens in a browser", () => {
      assert.equal(
        repoUrlFromRepository("asiloisad/community-invert-colors"),
        "https://github.com/asiloisad/community-invert-colors",
      );
    });

    it("normalizes full URLs, .git, and SSH remotes", () => {
      assert.equal(
        repoUrlFromRepository("https://github.com/owner/repo.git"),
        "https://github.com/owner/repo",
      );
      assert.equal(
        repoUrlFromRepository("git@github.com:owner/repo.git"),
        "https://github.com/owner/repo",
      );
      assert.equal(
        repoUrlFromRepository({ url: "git+https://github.com/owner/repo.git" }),
        "https://github.com/owner/repo",
      );
    });
  });

  describe("packageOrigin", () => {
    it("uses a catalog entry's installSource/repository", () => {
      assert.equal(
        packageOrigin({ name: "linter", repository: "author-a/linter" }),
        "github.com/author-a/linter",
      );
      assert.equal(
        packageOrigin({ name: "linter", installSource: "author-a/linter", repository: "x/y" }),
        "github.com/author-a/linter",
      );
    });

    it("normalizes a fork-style repository URL", () => {
      assert.equal(
        packageOrigin({
          name: "hydrogen-next",
          repository: "https://github.com/asiloisad/community-hydrogen-next",
          installSource: "https://github.com/asiloisad/community-hydrogen-next",
        }),
        "github.com/asiloisad/community-hydrogen-next",
      );
    });

    it("strips a version selector from the origin", () => {
      assert.equal(
        packageOrigin({ name: "invert-colors", installSource: "owner/repo@0.4.0" }),
        "github.com/owner/repo",
      );
    });

    it("prefers the recorded apmInstallSource.origin above all else", () => {
      const metadata = {
        name: "thing",
        repository: "upstream/thing",
        apmInstallSource: { type: "git", origin: "author/thing", repository: "other/thing" },
      };
      assert.equal(packageOrigin(metadata), "github.com/author/thing");
    });

    it("prefers apmInstallSource over the package.json repository (forks)", () => {
      // A fork whose package.json still points at the upstream repository must be
      // identified by where it was actually installed from, not the upstream.
      const metadata = {
        name: "hydrogen-next",
        repository: "https://github.com/upstream/community-hydrogen-next",
        apmInstallSource: {
          type: "git",
          source: "lumine-code/hydrogen-next",
          repository: "lumine-code/hydrogen-next",
        },
      };
      assert.equal(packageOrigin(metadata), "github.com/lumine-code/hydrogen-next");
    });

    it("falls back to the repository only when nothing else is known", () => {
      assert.equal(
        packageOrigin({ name: "thing", repository: "owner/thing" }),
        "github.com/owner/thing",
      );
      assert.equal(packageOrigin({ name: "thing" }), "");
      assert.equal(packageOrigin(null), "");
    });
  });

  describe("packageCoordinate", () => {
    it("returns the install slot (name) and the unique origin", () => {
      assert.deepEqual(packageCoordinate({ name: "linter", repository: "author-a/linter" }), {
        name: "linter",
        originKey: "github.com/author-a/linter",
      });
    });

    it("distinguishes the same name published from different sources", () => {
      const a = packageCoordinate({ name: "linter", repository: "author-a/linter" });
      const b = packageCoordinate({ name: "linter", repository: "author-b/linter" });
      assert.equal(a.name, b.name);
      assert.notEqual(a.originKey, b.originKey);
    });
  });

  describe("packagePanelKey", () => {
    it("does not key installed or built-in detail panels by name alone", () => {
      assert.equal(
        packagePanelKey({ name: "shared", repository: "owner/one" }),
        "origin:github.com/owner/one",
      );
      assert.equal(
        packagePanelKey({ name: "shared", repository: "owner/two" }),
        "origin:github.com/owner/two",
      );
      assert.equal(packagePanelKey({ name: "shared", packageKind: "builtin" }), "builtin:shared");
    });
  });
});
