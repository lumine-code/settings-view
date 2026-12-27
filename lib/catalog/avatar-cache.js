const fs = require("node:fs");
const path = require("node:path");

module.exports = class AvatarCache {
  constructor(packageManager) {
    this.packageManager = packageManager;
    // 5 hour expiry, used to keep the newest cached avatar around
    this.expiry = 1000 * 60 * 60 * 5;
    this.pending = new Map();
    this.expireAvatarCache();
  }

  // Public: Get an avatar image from the filesystem, fetching it first if necessary
  avatar(login, callback) {
    // A package list often has dozens of cards from the same owner.
    // Share only the in-flight lookup so the next visit still checks expiry.
    let request = this.pending.get(login);
    if (!request) {
      request = new Promise((resolve, reject) => {
        this.cachedAvatar(login, (_error, cached) => {
          if (cached) return resolve(cached);
          this.fetchAndCacheAvatar(login, (error, file) => (error ? reject(error) : resolve(file)));
        });
      }).finally(() => this.pending.delete(login));
      this.pending.set(login, request);
    }
    return request.then((file) => callback(null, file), callback);
  }

  online() {
    return navigator.onLine;
  }

  avatarPath(login) {
    return path.join(this.getCachePath(), `${login}-${Date.now()}`);
  }

  async listCachedAvatars(login) {
    const directory = this.getCachePath();
    const prefix = `${login}-`;
    const entries = await fs.promises.readdir(directory);
    return entries
      .filter((entry) => entry.startsWith(prefix) && /^\d+$/.test(entry.slice(prefix.length)))
      .map((entry) => path.join(directory, entry));
  }

  cachedAvatar(login, callback) {
    this.listCachedAvatars(login).then((files) => {
      files.sort().reverse();
      for (let imagePath of Array.from(files)) {
        const filename = path.basename(imagePath);
        const array = filename.split("-"),
          createdOn = array[array.length - 1];
        if (Date.now() - parseInt(createdOn) < this.expiry) {
          return callback(null, imagePath);
        }
      }
      return callback(null, null);
    }, callback);
  }

  fetchAndCacheAvatar(login, callback) {
    if (!this.online()) {
      return callback(null, null);
    } else {
      const imagePath = this.avatarPath(login);
      const url = `https://avatars.githubusercontent.com/${login}`;
      fetch(url, { headers: { "User-Agent": navigator.userAgent } })
        .then(async (response) => {
          const contentType = response.headers.get("content-type") || "";
          if (!response.ok || !contentType.startsWith("image/")) {
            return callback(null);
          }
          const buffer = Buffer.from(await response.arrayBuffer());
          await fs.promises.mkdir(path.dirname(imagePath), { recursive: true });
          try {
            await fs.promises.writeFile(imagePath, buffer);
          } catch (error) {
            await fs.promises.unlink(imagePath).catch(() => {});
            throw error;
          }
          callback(null, imagePath);
        })
        .catch((error) => callback(error));
    }
  }

  // The cache expiry doesn't need to be clever, or even compare dates, it just
  // needs to always keep around the newest item, and that item only. The localStorage
  // cache updates in place, so it doesn't need to be purged.

  expireAvatarCache() {
    const deleteAvatar = (child) => {
      const avatarPath = path.join(this.getCachePath(), child);
      fs.unlink(avatarPath, function (error) {
        if (error && error.code !== "ENOENT") {
          // Ignore cache paths that don't exist
          return console.warn(`Error deleting avatar (${error.code}): ${avatarPath}`);
        }
      });
    };

    return fs.readdir(this.getCachePath(), function (error, _files) {
      let key;
      if (_files == null) {
        _files = [];
      }
      const files = {};
      for (let filename of Array.from(_files)) {
        const parts = filename.split("-");
        const stamp = parts.pop();
        key = parts.join("-");
        if (files[key] == null) {
          files[key] = [];
        }
        files[key].push(`${key}-${stamp}`);
      }

      const result = [];
      for (key in files) {
        const children = files[key];
        children.sort();
        children.pop(); // keep
        // Right now a bunch of clients might be instantiated at once, so
        // we can just ignore attempts to unlink files that have already been removed
        // - this should be fixed with a singleton client
        result.push(children.forEach(deleteAvatar));
      }
      return result;
    });
  }

  getCachePath() {
    return this.cachePath != null
      ? this.cachePath
      : (this.cachePath = path.join(
          lumine.application.getPath("userData"),
          "Cache",
          "settings-view",
        ));
  }
};
