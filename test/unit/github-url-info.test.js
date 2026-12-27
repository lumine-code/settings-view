const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const gitHubUrlInfo = require("../../lib/catalog/github-url-info");

describe("github-url-info", () => {
  describe("fromUrl", () => {
    it("parses ssh URLs", () => {
      const info = gitHubUrlInfo.fromUrl("git@github.com:user/repo.git");
      assert.equal(info.type, "github");
      assert.equal(info.user, "user");
      assert.equal(info.project, "repo");
      assert.equal(info.default, "ssh");
      assert.equal(info.https(), "https://github.com/user/repo");
    });

    it("parses https URLs", () => {
      const info = gitHubUrlInfo.fromUrl("https://github.com/user/repo.git");
      assert.equal(info.type, "github");
      assert.equal(info.project, "repo");
      assert.equal(info.default, "https");
      assert.equal(info.toString(), "https://github.com/user/repo");
    });

    it("parses git+https URLs", () => {
      const info = gitHubUrlInfo.fromUrl("git+https://github.com/user/repo");
      assert.equal(info.type, "github");
      assert.equal(info.project, "repo");
    });

    it("parses shorthand user/repo", () => {
      const info = gitHubUrlInfo.fromUrl("user/repo");
      assert.equal(info.type, "github");
      assert.equal(info.user, "user");
      assert.equal(info.project, "repo");
      assert.equal(info.default, "shortcut");
      assert.equal(info.https(), "https://github.com/user/repo");
    });

    it("parses github: shorthand", () => {
      const info = gitHubUrlInfo.fromUrl("github:user/repo");
      assert.equal(info.default, "shortcut");
      assert.equal(info.project, "repo");
    });

    it("returns null for unparseable or non-GitHub input", () => {
      assert.equal(gitHubUrlInfo.fromUrl(""), null);
      assert.equal(gitHubUrlInfo.fromUrl(null), null);
      assert.equal(gitHubUrlInfo.fromUrl("https://example.com/a/b/c/d"), null);
    });
  });
});
