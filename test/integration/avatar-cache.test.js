const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");
const AvatarCache = require("../../lib/catalog/avatar-cache");

describe("AvatarCache", () => {
  let cache;

  beforeEach(() => {
    cache = new AvatarCache();
  });

  it("uses a fresh avatar without fetching it when offline", async (t) => {
    t.mock.method(cache, "online", () => false);
    const file = cache.avatarPath("test-user");
    t.mock.method(cache, "listCachedAvatars", async () => [file]);
    t.mock.method(cache, "fetchAndCacheAvatar");
    const callback = t.mock.fn();
    await cache.avatar("test-user", callback);
    assert.deepEqual(
      callback.mock.calls.map((call) => call.arguments),
      [[null, file]],
    );
    assert.equal(cache.fetchAndCacheAvatar.mock.callCount(), 0);
  });

  it("shares one read and fetch for a list of cards and rechecks the file on later visits", async (t) => {
    const directory = path.join(lumine.getConfigDirPath(), "avatars", "owners");
    t.mock.method(cache, "getCachePath", () => directory);
    t.mock.method(cache, "online", () => true);
    const list = t.mock.method(cache, "listCachedAvatars");
    const fetch = t.mock.method(
      window,
      "fetch",
      async () => new Response("avatar", { headers: { "content-type": "image/png" } }),
    );
    const read = () =>
      cache.avatar("same-owner", (error, file) => {
        assert.ifError(error);
        return file;
      });
    const files = await Promise.all(Array.from({ length: 40 }, read));
    assert.equal(list.mock.callCount(), 1);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(new Set(files).size, 1);
    assert.equal(fs.readFileSync(files[0], "utf8"), "avatar");
    assert.equal(await read(), files[0]);
    assert.equal(list.mock.callCount(), 2);
    fs.unlinkSync(files[0]);
    await read();
    assert.equal(fetch.mock.callCount(), 2);
  });

  it("delivers shared fetch failures and permits a later retry", async (t) => {
    const failure = new Error("offline");
    t.mock.method(cache, "online", () => true);
    t.mock.method(cache, "listCachedAvatars", async () => []);
    const fetch = t.mock.method(window, "fetch", async () => {
      throw failure;
    });
    const done = t.mock.fn();
    await Promise.all([cache.avatar("one", done), cache.avatar("one", done)]);
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(
      done.mock.calls.map((call) => call.arguments),
      [[failure], [failure]],
    );
    await cache.avatar("one", done);
    assert.equal(fetch.mock.callCount(), 2);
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
