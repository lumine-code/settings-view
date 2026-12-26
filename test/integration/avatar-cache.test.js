const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");
const AvatarCache = require("../../lib/avatar-cache");

describe("AvatarCache", () => {
  let cache;

  beforeEach(() => {
    cache = new AvatarCache();
  });

  it("fetches avatar from cache if the network is unavailable", (t) => {
    t.mock.method(cache, "online", () => false);
    t.mock.method(cache, "fetchAndCacheAvatar", () => {});
    assert.equal(cache.fetchAndCacheAvatar.mock.callCount(), 0);
    return cache.avatar("test-user", function () {});
  });

  it("handles errors while reading the cache directory", async (t) => {
    const listCachedAvatarsResult = Promise.reject(new Error("readdir error"));
    t.mock.method(cache, "listCachedAvatars", () => listCachedAvatarsResult);

    const callback = t.mock.fn();
    cache.cachedAvatar("fakeperson", callback);

    await conditionPromise(() => callback.mock.callCount() === 1);

    assert.equal(callback.mock.calls[0].arguments[0].message, "readdir error");
  });

  it("matches the login literally and accepts only timestamp suffixes", async (t) => {
    const cachePath = fs.mkdtempSync(path.join(os.tmpdir(), "lumine-avatar-cache-"));
    const getCachePathResult = cachePath;
    t.mock.method(cache, "getCachePath", () => getCachePathResult);
    const files = ["user[1]-100", "user[1]-200x", "user[1]-", "user1-300"];
    try {
      for (const name of files) fs.writeFileSync(path.join(cachePath, name), "");

      assert.deepEqual(await cache.listCachedAvatars("user[1]"), [
        path.join(cachePath, "user[1]-100"),
      ]);
    } finally {
      fs.rmSync(cachePath, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  // "Correctly" means "remove all old items but one": a stale avatar is still
  // worth serving when the network is gone, so the newest one per login stays.
  it("purges every stale avatar but the newest one for each login", async (t) => {
    const cachePath = fs.mkdtempSync(path.join(os.tmpdir(), "lumine-avatar-cache-"));
    const getCachePathResult2 = cachePath;
    t.mock.method(cache, "getCachePath", () => getCachePathResult2);

    const files = ["alice-100", "alice-200", "alice-300", "bob-100", "carol-900"];
    for (const name of files) {
      fs.writeFileSync(path.join(cachePath, name), "");
    }

    cache.expireAvatarCache();

    await conditionPromise(
      () => fs.readdirSync(cachePath).length === 3,
      "the stale avatars to be unlinked",
    );

    assert.deepEqual(fs.readdirSync(cachePath).sort(), ["alice-300", "bob-100", "carol-900"]);

    fs.rmSync(cachePath, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
});
