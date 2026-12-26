const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("fs");
const os = require("os");
const path = require("path");
const PackageCatalogClient = require("../../lib/package-catalog-client");
const { GIT_CONCURRENCY, normalizeCatalogSource, TaskQueue } = PackageCatalogClient;

const SHA_1 = "1111111111111111111111111111111111111111";
const SHA_2 = "2222222222222222222222222222222222222222";

function createSnapshot({
  repository = "owner/package",
  source = repository,
  name = "sample-package",
  sha = SHA_1,
  version = "1.0.0",
  description = "From its catalog snapshot",
  featured,
} = {}) {
  const tag = { name: `v${version}`, version, sha };
  return {
    source,
    ...(featured === undefined ? {} : { featured }),
    resolvedSha: sha,
    selectedRef: { type: "latest", value: tag.name },
    refs: {
      defaultBranch: "main",
      headSha: SHA_2,
      latestStable: tag,
      tags: [tag],
    },
    metadata: {
      name,
      version,
      description,
      repository,
      engines: { lumine: "*" },
    },
  };
}

function createStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.get(key) || null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
  };
}

function textResponse(status, body, headers = {}) {
  return {
    status,
    headers: { get: (name) => headers[name.toLowerCase()] || null },
    text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)),
  };
}

function createPackageManager(t, { branches = false } = {}) {
  return {
    runCatalogGit: t.mock.fn((args) => {
      if (args[0] !== "ls-remote") return Promise.resolve({ stdout: "" });
      const includeBranches = args.includes("refs/heads/*");
      return Promise.resolve({
        stdout: [
          "ref: refs/heads/main\tHEAD",
          `${SHA_1}\tHEAD`,
          `${SHA_1}\trefs/tags/v1.0.0`,
          `${SHA_2}\trefs/tags/v2.0.0-beta.1`,
          ...(includeBranches || branches
            ? [`${SHA_1}\trefs/heads/main`, `${SHA_2}\trefs/heads/Next`]
            : []),
        ].join("\n"),
      });
    }),
  };
}

function createFetch(t, catalogs = {}) {
  return t.mock.fn((url) => {
    if (Object.hasOwn(catalogs, url)) return Promise.resolve(textResponse(200, catalogs[url]));
    if (url.includes("raw.githubusercontent.com/owner/package/")) {
      return Promise.resolve(
        textResponse(200, {
          name: "sample-package",
          version: "1.0.0",
          description: "From its repository",
          repository: "https://github.com/OWNER/package.git",
          engines: { lumine: "*" },
          readme: "# Must remain lazy",
          badges: [{ image: "https://example.test/badge.svg" }],
        }),
      );
    }
    return Promise.resolve(textResponse(404, "not found"));
  });
}

describe("PackageCatalogClient", function () {
  it("does not let an older async filesystem write overwrite a newer sync write", async (t) => {
    const cachePath = fs.mkdtempSync(path.join(os.tmpdir(), "lumine-catalog-cache-"));
    const client = new PackageCatalogClient({ cachePath });
    const originalWriteFile = fs.promises.writeFile.bind(fs.promises);
    let releaseWrite;
    const heldWrite = new Promise((resolve) => {
      releaseWrite = resolve;
    });
    const writeFile = t.mock.method(fs.promises, "writeFile", async (...args) => {
      await originalWriteFile(...args);
      await heldWrite;
    });

    try {
      const pendingWrite = client.writeCacheAsync({ schemaVersion: 2, marker: "old" });
      await conditionPromise(() => writeFile.mock.callCount() === 1);
      client.writeCache({ schemaVersion: 2, marker: "new" });
      releaseWrite();
      await pendingWrite;

      assert.equal(client.readCache().marker, "new");
    } finally {
      releaseWrite();
      fs.rmSync(cachePath, { recursive: true, force: true });
    }
  });

  it("discards a staged catalog file if its owner abandons the load before publication", async (t) => {
    const cachePath = fs.mkdtempSync(path.join(os.tmpdir(), "lumine-catalog-cache-"));
    const catalogUrl = "https://catalog.test/sources.json";
    const controller = new AbortController();
    const client = new PackageCatalogClient({
      cachePath,
      fetchImpl: createFetch(t, { [catalogUrl]: [createSnapshot()] }),
    });
    client.writeCache({ schemaVersion: 2, catalogSources: ["previous-source"] });

    let abandoned = false;
    let markStaged, releaseWrite;
    const staged = new Promise((resolve) => (markStaged = resolve));
    const heldWrite = new Promise((resolve) => (releaseWrite = resolve));
    const originalWriteFile = fs.promises.writeFile.bind(fs.promises);
    t.mock.method(fs.promises, "writeFile", async (...args) => {
      await originalWriteFile(...args);
      markStaged();
      await heldWrite;
    });

    const loading = client.loadAll([catalogUrl], {
      refresh: true,
      signal: controller.signal,
      canPublish: () => !abandoned,
    });
    try {
      await Promise.race([staged, loading]);
      abandoned = true;
      controller.abort();
      releaseWrite();
      const result = await loading;

      assert.equal(result.superseded, true);
      assert.deepEqual(client.readCache().catalogSources, ["previous-source"]);
      assert.deepEqual(fs.readdirSync(cachePath), [path.basename(client.cacheFilePath())]);
    } finally {
      releaseWrite();
      fs.rmSync(cachePath, { recursive: true, force: true });
    }
  });

  describe("concurrent cache writes", () => {
    const catalogUrl = "https://catalog.test/index.json";
    const pack = {
      originKey: "github.com/owner/package",
      repository: "owner/package",
      resolvedSha: SHA_1,
    };
    const documentKey = `${pack.originKey}@${SHA_1}`;
    const manifestKey = `${pack.originKey}@${SHA_2}`;
    const documents = {
      "README.md": "# Exact README",
      LICENSE: "Own MIT terms",
      THIRD_PARTY_NOTICES: "Inherited terms",
    };
    const catalogRecord = createSnapshot({ name: "catalog-package" });
    const updateManifest = createSnapshot({ name: "update-package", version: "2.0.0" }).metadata;

    function createClient(t, { cachePath, waitForCatalog, waitForDetails } = {}) {
      const fetchImpl = t.mock.fn(async (url) => {
        if (url === catalogUrl) {
          await waitForCatalog;
          return textResponse(200, [catalogRecord]);
        }
        await waitForDetails;
        const document = documents[url.split("/").pop()];
        return document ? textResponse(200, document) : textResponse(404, "Not found");
      });
      const client = new PackageCatalogClient({
        cachePath,
        storage: cachePath ? null : createStorage(),
        fetchImpl,
      });
      t.mock.method(client, "fetchManifest", async () => {
        await waitForDetails;
        return updateManifest;
      });
      return client;
    }

    function inspectUpdate(client) {
      return client.inspectResolvedManifest(pack, SHA_2, { type: "latest", value: "v2.0.0" });
    }

    function expectCatalog(cache) {
      assert.deepEqual(cache.catalogSources, [catalogUrl]);
      assert.deepEqual(
        Object.values(cache.packages).map(({ name }) => name),
        ["catalog-package"],
      );
    }

    function expectDetails(cache) {
      assert.equal(cache.readmes?.[documentKey]?.body, documents["README.md"]);
      assert.equal(cache.licenses?.[`${documentKey}:LICENSE`]?.body, documents.LICENSE);
      assert.equal(
        cache.licenses?.[`${documentKey}:THIRD_PARTY_NOTICES`]?.body,
        documents.THIRD_PARTY_NOTICES,
      );
      assert.deepEqual(cache.manifests?.[manifestKey], updateManifest);
    }

    it("preserves details cached while the catalog was fetching", async (t) => {
      const catalog = Promise.withResolvers();
      const client = createClient(t, { waitForCatalog: catalog.promise });
      const refresh = client.loadAll([catalogUrl], { refresh: true });

      try {
        await conditionPromise(() => client.fetchImpl.mock.callCount() > 0);
        await client.loadReadme(pack);
        await client.loadLicense(pack);
        await client.loadThirdPartyNotices(pack);
        await inspectUpdate(client);
        expectDetails(client.readCache());
      } finally {
        catalog.resolve();
        await refresh;
      }

      const cache = client.readCache();
      expectCatalog(cache);
      expectDetails(cache);
    });

    it("preserves a catalog published during parallel detail fetches", async (t) => {
      const details = Promise.withResolvers();
      const client = createClient(t, { waitForDetails: details.promise });
      const loading = Promise.all([
        client.loadReadme(pack),
        client.loadLicense(pack),
        client.loadThirdPartyNotices(pack),
        inspectUpdate(client),
      ]);

      try {
        await conditionPromise(() => client.fetchImpl.mock.callCount() === 3);
        await client.loadAll([catalogUrl], { refresh: true });
        expectCatalog(client.readCache());
      } finally {
        details.resolve();
        await loading;
      }

      const cache = client.readCache();
      expectCatalog(cache);
      expectDetails(cache);
    });

    it("keeps a catalog and a detail write completed between staging and rename", async (t) => {
      const cachePath = fs.mkdtempSync(path.join(os.tmpdir(), "lumine-catalog-cache-"));
      const client = createClient(t, { cachePath });
      const staged = Promise.withResolvers();
      const release = Promise.withResolvers();
      const writeFile = fs.promises.writeFile.bind(fs.promises);
      t.mock.method(fs.promises, "writeFile", async (...args) => {
        await writeFile(...args);
        staged.resolve();
        await release.promise;
      });

      const refresh = client.loadAll([catalogUrl], { refresh: true });
      try {
        await Promise.race([staged.promise, refresh]);
        await client.loadReadme(pack);
        assert.equal(client.readCache().readmes[documentKey].body, documents["README.md"]);
        release.resolve();
        await refresh;

        const cache = client.readCache();
        expectCatalog(cache);
        assert.equal(cache.readmes[documentKey].body, documents["README.md"]);
        assert.deepEqual(fs.readdirSync(cachePath), [path.basename(client.cacheFilePath())]);
      } finally {
        release.resolve();
        await refresh.catch(() => {});
        fs.rmSync(cachePath, { recursive: true, force: true });
      }
    });
  });

  it("normalizes index.json catalog locations", function () {
    assert.equal(
      normalizeCatalogSource("owner/catalog"),
      "https://raw.githubusercontent.com/owner/catalog/HEAD/index.json",
    );
    assert.equal(
      normalizeCatalogSource("https://github.com/owner/catalog.git"),
      "https://raw.githubusercontent.com/owner/catalog/HEAD/index.json",
    );
    assert.equal(
      normalizeCatalogSource("https://catalog.example/community"),
      "https://catalog.example/community/index.json",
    );
    assert.equal(
      normalizeCatalogSource("https://example.test/index.json"),
      "https://example.test/index.json",
    );
  });

  it("accepts source strings and pre-resolved snapshots, and rejects the old metadata schema", function () {
    const client = new PackageCatalogClient({ storage: createStorage() });
    const entries = client.validate(["owner/package@1.0.0", createSnapshot()]);
    assert.partialDeepStrictEqual(entries[0], {
      originKey: "github.com/owner/package",
      repository: "owner/package",
      selector: { type: "tag", value: "1.0.0" },
    });
    assert.partialDeepStrictEqual(entries[1].catalogSnapshot, {
      featured: false,
      resolvedSha: SHA_1,
      selectedRef: { type: "latest", value: "v1.0.0" },
    });
    assert.throws(() => client.validate({ schemaVersion: 1, packages: [] }));
    assert.throws(() => client.validate(["owner/package#abcdef1"]));
  });

  it("uses a valid catalog snapshot without repository or manifest requests", async (t) => {
    const catalogUrl = "https://catalog.test/index.json";
    const packageManager = createPackageManager(t);
    const fetchImpl = createFetch(t, { [catalogUrl]: [createSnapshot({ featured: true })] });
    const client = new PackageCatalogClient({
      fetchImpl,
      packageManager,
      storage: createStorage(),
      lumineVersion: () => "1.132.1",
    });

    const catalog = await client.loadAll([catalogUrl], { refresh: true });

    assert.partialDeepStrictEqual(catalog.packages[0], {
      name: "sample-package",
      version: "1.0.0",
      featured: true,
      resolvedSha: SHA_1,
      selectedRef: { type: "latest", value: "v1.0.0" },
      updatePolicy: "latest-tag",
      status: "ready",
    });
    assert.equal(catalog.packages[0].metadata, undefined);
    assert.equal(packageManager.runCatalogGit.mock.callCount(), 0);
    assert.equal(fetchImpl.mock.callCount(), 1);
    assert.equal(fetchImpl.mock.calls.at(-1).arguments[0], catalogUrl);
  });

  it("hydrates source-only and snapshot entries together in one mixed catalog", async (t) => {
    const catalogUrl = "https://catalog.test/index.json";
    const packageManager = createPackageManager(t);
    const fetchImpl = createFetch(t, {
      [catalogUrl]: [
        "owner/package",
        createSnapshot({
          repository: "owner/snapshot-package",
          name: "snapshot-package",
        }),
      ],
    });
    const client = new PackageCatalogClient({
      fetchImpl,
      packageManager,
      storage: createStorage(),
    });

    const catalog = await client.loadAll([catalogUrl], { refresh: true });

    assert.deepEqual(catalog.packages.map(({ name }) => name).sort(), [
      "sample-package",
      "snapshot-package",
    ]);
    assert.equal(packageManager.runCatalogGit.mock.callCount(), 1);
    assert.equal(fetchImpl.mock.callCount(), 2);
  });

  it("accepts pre-resolved default-branch, branch, tag, and commit selections", async (t) => {
    const catalogUrl = "https://catalog.test/index.json";
    const defaultBranch = createSnapshot({
      repository: "owner/default-package",
      name: "default-package",
      sha: SHA_1,
    });
    defaultBranch.selectedRef = { type: "default", value: "main" };
    defaultBranch.refs = {
      defaultBranch: "main",
      headSha: SHA_1,
      latestStable: null,
      tags: [{ name: "v2.0.0-beta.1", version: "2.0.0-beta.1", sha: SHA_2 }],
    };
    const branch = createSnapshot({
      repository: "owner/branch-package",
      source: "owner/branch-package~next",
      name: "branch-package",
    });
    branch.selectedRef = { type: "branch", value: "next" };
    const tag = createSnapshot({
      repository: "owner/tag-package",
      source: "owner/tag-package@1.0.0",
      name: "tag-package",
    });
    tag.selectedRef = { type: "tag", value: "v1.0.0" };
    const commit = createSnapshot({
      repository: "owner/commit-package",
      source: `owner/commit-package#${SHA_1}`,
      name: "commit-package",
    });
    commit.selectedRef = { type: "commit", value: SHA_1 };

    const packageManager = createPackageManager(t);
    const client = new PackageCatalogClient({
      fetchImpl: createFetch(t, { [catalogUrl]: [defaultBranch, branch, tag, commit] }),
      packageManager,
      storage: createStorage(),
    });

    const catalog = await client.loadAll([catalogUrl], { refresh: true });
    const policies = Object.fromEntries(
      catalog.packages.map((pack) => [pack.name, pack.updatePolicy]),
    );

    assert.deepEqual(policies, {
      "default-package": "default-branch",
      "branch-package": "branch",
      "tag-package": "pinned",
      "commit-package": "pinned",
    });
    assert.equal(packageManager.runCatalogGit.mock.callCount(), 0);
  });

  it("falls back to live hydration when a safe snapshot is invalid", async (t) => {
    const catalogUrl = "https://catalog.test/index.json";
    const invalidSnapshot = { ...createSnapshot({ featured: true }), unexpected: true };
    const packageManager = createPackageManager(t);
    const fetchImpl = createFetch(t, { [catalogUrl]: [invalidSnapshot] });
    const client = new PackageCatalogClient({
      fetchImpl,
      packageManager,
      storage: createStorage(),
    });

    const catalog = await client.loadAll([catalogUrl], { refresh: true });

    assert.partialDeepStrictEqual(catalog.packages[0], {
      name: "sample-package",
      featured: false,
      resolvedSha: SHA_1,
      status: "ready",
    });
    assert.ok(packageManager.runCatalogGit.mock.callCount() > 0);
    assert.equal(
      fetchImpl.mock.calls
        .map((call) => call.arguments)
        .some(([url]) => url.includes(`/${SHA_1}/package.json`)),
      true,
    );
  });

  it("does not accept featured promotion from a source-only package manifest", async (t) => {
    const catalogUrl = "https://catalog.test/index.json";
    const fetchImpl = t.mock.fn((url) => {
      if (url === catalogUrl) return Promise.resolve(textResponse(200, ["owner/package"]));
      if (url.endsWith("/package.json")) {
        return Promise.resolve(
          textResponse(200, {
            name: "sample-package",
            version: "1.0.0",
            repository: "owner/package",
            engines: { lumine: "*" },
            featured: true,
          }),
        );
      }
      return Promise.resolve(textResponse(404, "not found"));
    });
    const client = new PackageCatalogClient({
      fetchImpl,
      packageManager: createPackageManager(t),
      storage: createStorage(),
    });

    const catalog = await client.loadAll([catalogUrl], { refresh: true });

    assert.equal(catalog.packages[0].featured, false);
  });

  it("keeps the first snapshot and reports a conflict when a later catalog has another SHA", async (t) => {
    const first = "https://one.test/index.json";
    const second = "https://two.test/index.json";
    const packageManager = createPackageManager(t);
    const client = new PackageCatalogClient({
      fetchImpl: createFetch(t, {
        [first]: [createSnapshot({ description: "First catalog" })],
        [second]: [
          createSnapshot({
            sha: SHA_2,
            version: "2.0.0",
            description: "Second catalog",
            featured: true,
          }),
        ],
      }),
      packageManager,
      storage: createStorage(),
    });

    const catalog = await client.loadAll([first, second], { refresh: true });

    assert.equal(catalog.packages.length, 1);
    assert.partialDeepStrictEqual(catalog.packages[0], {
      description: "First catalog",
      featured: false,
      resolvedSha: SHA_1,
      selectorConflict: true,
    });
    assert.deepEqual(catalog.packages[0].catalogSources, [first, second]);
    assert.equal(packageManager.runCatalogGit.mock.callCount(), 0);
  });

  it("merges installed-package update results into the cached entries", function () {
    const storage = createStorage();
    storage.setItem(
      "settings-view:package-catalog-v2",
      JSON.stringify({
        schemaVersion: 2,
        lastFetch: 1,
        catalogSources: ["https://catalog.test/index.json"],
        manifests: {},
        readmes: {},
        packages: {
          "github.com/owner/pkg": {
            originKey: "github.com/owner/pkg",
            name: "pkg",
            version: "1.0.0",
          },
        },
      }),
    );
    const client = new PackageCatalogClient({ storage });

    client.mergeInstalledUpdates([
      {
        apmInstallSource: { origin: "github.com/owner/pkg" },
        latestSha: "a".repeat(40),
        latestVersion: "1.1.0",
      },
      { apmInstallSource: { origin: "github.com/owner/absent" }, latestSha: "b".repeat(40) },
    ]);

    const cache = JSON.parse(storage.getItem("settings-view:package-catalog-v2"));
    assert.equal(cache.packages["github.com/owner/pkg"].latestSha, "a".repeat(40));
    assert.equal(cache.packages["github.com/owner/pkg"].latestVersion, "1.1.0");
    // Existing catalog fields are preserved, and unknown origins are ignored.
    assert.equal(cache.packages["github.com/owner/pkg"].name, "pkg");
    assert.equal(cache.packages["github.com/owner/absent"], undefined);
  });

  it("blocks unsafe automatic repository transports and local targets", function () {
    const client = new PackageCatalogClient({ storage: createStorage() });
    assert.throws(() => client.validate(["git@github.com:owner/package.git"]));
    assert.throws(() => client.validate(["file:///tmp/package"]));
    assert.throws(() => client.validate(["https://127.0.0.1/package"]));
    assert.throws(() => client.validate(["https://user:secret@example.test/package"]));
  });

  it("hydrates names and metadata from the exact selected SHA", async (t) => {
    const catalogUrl = "https://catalog.test/sources.json";
    const fetchImpl = createFetch(t, { [catalogUrl]: ["owner/package"] });
    const client = new PackageCatalogClient({
      fetchImpl,
      packageManager: createPackageManager(t),
      storage: createStorage(),
      lumineVersion: () => "1.132.1",
    });

    const catalog = await client.loadAll([catalogUrl], { refresh: true });
    assert.equal(catalog.packages.length, 1);
    assert.partialDeepStrictEqual(catalog.packages[0], {
      name: "sample-package",
      originKey: "github.com/owner/package",
      resolvedSha: SHA_1,
      selectedRef: { type: "latest", value: "v1.0.0" },
      status: "ready",
      readme: undefined,
      badges: [],
    });
    assert.equal(
      fetchImpl.mock.calls
        .map((call) => call.arguments)
        .some((args) => args[0].includes(`/${SHA_1}/package.json`)),
      true,
    );
  });

  it("shows an engine-incompatible package instead of rejecting it", async (t) => {
    const catalogUrl = "https://catalog.test/index.json";
    const fetchImpl = t.mock.fn((url) => {
      if (url === catalogUrl) return Promise.resolve(textResponse(200, ["owner/package"]));
      if (url.includes(`/${SHA_1}/package.json`)) {
        return Promise.resolve(
          textResponse(200, {
            name: "sample-package",
            version: "1.0.0",
            repository: "https://github.com/owner/package.git",
            engines: { lumine: ">=999.0.0" },
          }),
        );
      }
      return Promise.resolve(textResponse(404, "not found"));
    });
    const client = new PackageCatalogClient({
      fetchImpl,
      packageManager: createPackageManager(t),
      storage: createStorage(),
      lumineVersion: () => "1.132.1",
    });

    const catalog = await client.loadAll([catalogUrl], { refresh: true });
    assert.partialDeepStrictEqual(catalog.packages[0], {
      name: "sample-package",
      originKey: "github.com/owner/package",
      status: "ready",
    });
    assert.deepEqual(catalog.packages[0].engines, { lumine: ">=999.0.0" });
  });

  it("clears an earlier origin mismatch once a corrected release is published", async (t) => {
    const catalogUrl = "https://catalog.test/sources.json";
    // v1.0.0 ships a manifest whose repository points at the wrong origin; a
    // later v1.1.0 corrects it. Manifests are keyed by SHA, so the corrected
    // release is fetched fresh instead of reusing the rejected manifest.
    let tags = [`${SHA_1}\trefs/tags/v1.0.0`];
    const packageManager = {
      runCatalogGit: t.mock.fn((args) => {
        if (args[0] !== "ls-remote") return Promise.resolve({ stdout: "" });
        return Promise.resolve({
          stdout: ["ref: refs/heads/main\tHEAD", `${SHA_1}\tHEAD`, ...tags].join("\n"),
        });
      }),
    };
    const fetchImpl = t.mock.fn((url) => {
      if (url === catalogUrl) return Promise.resolve(textResponse(200, ["owner/package"]));
      if (url.includes(`/${SHA_1}/package.json`)) {
        return Promise.resolve(
          textResponse(200, {
            name: "sample-package",
            version: "1.0.0",
            repository: "https://github.com/someone-else/package.git",
            engines: { lumine: "*" },
          }),
        );
      }
      if (url.includes(`/${SHA_2}/package.json`)) {
        return Promise.resolve(
          textResponse(200, {
            name: "sample-package",
            version: "1.1.0",
            repository: "https://github.com/owner/package.git",
            engines: { lumine: "*" },
          }),
        );
      }
      return Promise.resolve(textResponse(404, "not found"));
    });
    const client = new PackageCatalogClient({
      fetchImpl,
      packageManager,
      storage: createStorage(),
      lumineVersion: () => "1.132.1",
    });

    const catalog = await client.loadAll([catalogUrl], { refresh: true }).then((catalog) => {
      // The mismatched manifest fails strict origin validation.
      assert.partialDeepStrictEqual(catalog.packages[0], {
        originKey: "github.com/owner/package",
        status: "error",
        unverifiedName: true,
      });
      // Upstream corrects the repository field and publishes a new stable tag.
      tags = [`${SHA_1}\trefs/tags/v1.0.0`, `${SHA_2}\trefs/tags/v1.1.0`];
      return client.loadAll([catalogUrl], { refresh: true });
    });
    assert.partialDeepStrictEqual(catalog.packages[0], {
      name: "sample-package",
      originKey: "github.com/owner/package",
      resolvedSha: SHA_2,
      selectedRef: { type: "latest", value: "v1.1.0" },
      status: "ready",
    });
  });

  it("inspects an installed update at its exact SHA through Git", async (t) => {
    const storage = createStorage();
    const client = new PackageCatalogClient({
      packageManager: createPackageManager(t),
      storage,
      lumineVersion: () => "1.132.1",
    });
    const fetchManifestResult = Promise.resolve({
      name: "renamed-package",
      version: "2.0.0",
      repository: "owner/package",
      engines: { lumine: "*" },
    });
    t.mock.method(client, "fetchManifest", () => fetchManifestResult);

    const metadata = await client.inspectResolvedManifest(
      {
        name: "old-package",
        apmInstallSource: {
          origin: "github.com/owner/package",
          repository: "owner/package",
        },
      },
      SHA_2,
      { type: "latest", value: "v2.0.0" },
    );
    assert.equal(metadata.name, "renamed-package");
    assert.ok(
      ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
        client.fetchManifest.mock.calls,
        [
          {
            originKey: "github.com/owner/package",
            repository: "owner/package",
            manualSource: true,
          },
          SHA_2,
          null,
        ],
      ),
    );
  });

  it("uses the persistent cache without automatic revalidation", async (t) => {
    const catalogUrl = "https://catalog.test/sources.json";
    const storage = createStorage();
    const fetchImpl = createFetch(t, { [catalogUrl]: ["owner/package"] });
    const client = new PackageCatalogClient({
      fetchImpl,
      packageManager: createPackageManager(t),
      storage,
    });

    const catalog = await client
      .loadAll([catalogUrl], { refresh: true })
      .then(() => {
        fetchImpl.mock.resetCalls();
        return client.loadAll([catalogUrl]);
      })
      .then((catalog) => {
        assert.equal(catalog.cached, true);
        assert.equal(catalog.packages[0].name, "sample-package");
        assert.equal(fetchImpl.mock.callCount(), 0);
        return client.loadAll([catalogUrl, "new/catalog"], { cacheOnly: true });
      });
    assert.equal(catalog.packages[0].name, "sample-package");
    assert.deepEqual(catalog.pendingSources, [
      "https://raw.githubusercontent.com/new/catalog/HEAD/index.json",
    ]);
  });

  it("preserves the complete previous cache when a refresh is cancelled", async (t) => {
    const catalogUrl = "https://catalog.test/sources.json";
    const controller = new AbortController();
    const storage = createStorage();
    storage.setItem(
      "settings-view:package-catalog-v2",
      JSON.stringify({
        schemaVersion: 2,
        lastFetch: 123,
        catalogSources: [catalogUrl],
        manifests: {},
        readmes: {},
        packages: {
          "github.com/owner/package": {
            name: "cached-package",
            originKey: "github.com/owner/package",
            repository: "owner/package",
            installSource: "owner/package",
            catalogSources: [catalogUrl],
            status: "ready",
          },
        },
      }),
    );
    const client = new PackageCatalogClient({
      fetchImpl: createFetch(t, {
        [catalogUrl]: [
          createSnapshot({ repository: "owner/completed", name: "completed-package" }),
          createSnapshot({ repository: "owner/late", name: "late-package" }),
        ],
      }),
      storage,
    });

    const catalog = await client
      .loadAll([catalogUrl], {
        refresh: true,
        signal: controller.signal,
        onRecord: () => controller.abort(),
      })
      .then((catalog) => {
        assert.equal(catalog.cancelled, true);
        assert.equal(catalog.lastFetch, 123);
        assert.deepEqual(
          catalog.packages.map(({ name }) => name),
          ["cached-package", "completed-package"],
        );
        return client.loadAll([catalogUrl], { cacheOnly: true });
      });
    assert.deepEqual(
      catalog.packages.map(({ name }) => name),
      ["cached-package", "completed-package"],
    );
  });

  it("waits for IPC cancellation to be acknowledged before committing a partial catalog", async (t) => {
    const catalogUrl = "https://catalog.test/index.json";
    const pendingUrl = "https://additional.catalog.test/index.json";
    const controller = new AbortController();
    const cancelRequested = Promise.withResolvers();
    const acknowledgeCancellation = Promise.withResolvers();
    const previous = {
      schemaVersion: 2,
      catalogSources: [catalogUrl],
      lastFetch: 123,
      packages: {
        "github.com/owner/cached": {
          name: "cached-package",
          originKey: "github.com/owner/cached",
          catalogSources: [catalogUrl],
        },
      },
    };
    const cacheService = t.mock.fn(async (request) => {
      switch (request.type) {
        case "read":
          return previous;
        case "begin":
          return true;
        case "cancel":
          cancelRequested.resolve();
          return acknowledgeCancellation.promise;
        case "commit":
          return {
            published: true,
            cache: {
              ...previous,
              packages: { ...previous.packages, ...request.packages },
            },
          };
        default:
          throw new Error(`Unexpected cache IPC request: ${request.type}`);
      }
    });
    const client = new PackageCatalogClient({
      cacheService,
      fetchImpl: createFetch(t, {
        [catalogUrl]: [
          createSnapshot({ name: "completed-package", repository: "owner/completed" }),
        ],
        [pendingUrl]: [createSnapshot({ name: "late-package", repository: "owner/late" })],
      }),
    });
    const loading = client.loadAll([catalogUrl, pendingUrl], {
      refresh: true,
      signal: controller.signal,
      onRecord: () => controller.abort(),
    });
    const requests = () =>
      cacheService.mock.calls.map((call) => call.arguments).map(([request]) => request);

    try {
      await Promise.race([
        cancelRequested.promise,
        loading.then(() => {
          throw new Error("Refresh finished before sending IPC cancellation");
        }),
      ]);
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(
        requests().map(({ type }) => type),
        ["read", "begin", "cancel"],
      );
      const [, begin, cancel] = requests();
      assert.deepEqual(begin.sources, [catalogUrl, pendingUrl]);
      assert.equal(cancel.id, begin.id);

      acknowledgeCancellation.resolve(true);
      const result = await loading;
      assert.deepEqual(
        requests().map(({ type }) => type),
        ["read", "begin", "cancel", "commit"],
      );
      const commit = requests().at(-1);
      assert.equal(commit.id, begin.id);
      assert.equal(commit.cancelled, true);
      assert.deepEqual(Object.keys(commit.packages), ["github.com/owner/completed"]);
      assert.equal(result.cancelled, true);
      assert.equal(result.lastFetch, 123);
      assert.deepEqual(result.pendingSources, [pendingUrl]);
      assert.deepEqual(result.packages.map(({ name }) => name).sort(), [
        "cached-package",
        "completed-package",
      ]);
    } finally {
      acknowledgeCancellation.resolve(true);
      await loading;
    }
  });

  it("returns older loads to their own callers without overwriting a newer published catalog", async () => {
    const first = "https://first.catalog.test/index.json";
    const second = "https://second.catalog.test/index.json";
    let releaseFirst;
    const firstResponse = new Promise((resolve) => (releaseFirst = resolve));
    const client = new PackageCatalogClient({
      storage: createStorage(),
      fetchImpl: (url) =>
        url === first
          ? firstResponse
          : Promise.resolve(textResponse(200, [createSnapshot({ name: "newer-package" })])),
    });
    const controller = new AbortController();
    const older = client.loadAll([first], { refresh: true, signal: controller.signal });
    try {
      const latest = await client.loadAll([second], { refresh: true });
      assert.equal(latest.superseded, false);
      assert.equal(controller.signal.aborted, false);
    } finally {
      releaseFirst(textResponse(200, [createSnapshot({ name: "older-package" })]));
    }
    const result = await older;
    assert.equal(result.cancelled, false);
    assert.equal(result.superseded, true);
    assert.deepEqual(
      result.packages.map(({ name }) => name),
      ["older-package"],
    );
    assert.deepEqual(client.readCache().catalogSources, [second]);
  });

  it("returns the newer published commit to an older caller using the same ordered sources", async () => {
    const first = "https://first.catalog.test/index.json";
    const second = "https://second.catalog.test/index.json";
    const firstStarted = Promise.withResolvers();
    const previousResponse = Promise.withResolvers();
    const winner = createSnapshot({ sha: SHA_2, version: "2.0.0" });
    let firstRequests = 0;
    const fetchImpl = async (url) => {
      if (url === second) return textResponse(200, []);
      if (firstRequests++ > 0) return textResponse(200, [winner]);
      firstStarted.resolve();
      return previousResponse.promise;
    };
    const client = new PackageCatalogClient({ fetchImpl, storage: createStorage() });
    const sources = [first, second];
    let active = true;
    const older = client.loadAll(sources, { refresh: true, canPublish: () => active });

    try {
      await firstStarted.promise;
      const newer = await client.loadAll(sources, { refresh: true });
      assert.deepEqual(
        newer.packages.map(({ resolvedSha }) => resolvedSha),
        [SHA_2],
      );
      active = false;
    } finally {
      previousResponse.resolve(textResponse(200, [createSnapshot()]));
    }

    const result = await older;
    assert.equal(result.superseded, true);
    assert.deepEqual(
      result.packages.map(({ resolvedSha }) => resolvedSha),
      [SHA_2],
    );
    assert.equal(client.readCache().packages["github.com/owner/package"].resolvedSha, SHA_2);
  });

  it("lets a viable earlier refresh publish after a later refresh is cancelled before any record", async (t) => {
    const catalogUrl = "https://catalog.test/index.json";
    const earlierResponse = Promise.withResolvers();
    const laterResponse = Promise.withResolvers();
    const fetchImpl = t.mock.fn(
      (
        (values) => () =>
          values.shift()
      )([
        Promise.resolve(textResponse(200, [createSnapshot()])),
        earlierResponse.promise,
        laterResponse.promise,
      ]),
    );
    const client = new PackageCatalogClient({ fetchImpl, storage: createStorage() });
    await client.loadAll([catalogUrl], { refresh: true });
    const earlier = client.loadAll([catalogUrl], { refresh: true });

    try {
      await conditionPromise(() => fetchImpl.mock.callCount() === 2);
      const controller = new AbortController();
      const onRecord = t.mock.fn();
      const later = client.loadAll([catalogUrl], {
        refresh: true,
        signal: controller.signal,
        onRecord,
      });
      await conditionPromise(() => fetchImpl.mock.callCount() === 3);
      controller.abort();
      laterResponse.resolve(textResponse(200, [createSnapshot({ name: "cancelled-package" })]));
      const cancelled = await later;
      assert.equal(onRecord.mock.callCount(), 0);
      assert.equal(cancelled.cancelled, true);
      assert.deepEqual(
        cancelled.packages.map(({ resolvedSha }) => resolvedSha),
        [SHA_1],
      );
    } finally {
      laterResponse.resolve(textResponse(200, []));
      earlierResponse.resolve(
        textResponse(200, [createSnapshot({ sha: SHA_2, version: "2.0.0" })]),
      );
    }

    const result = await earlier;
    assert.equal(result.superseded, false);
    assert.equal(client.readCache().packages["github.com/owner/package"].resolvedSha, SHA_2);
  });

  it("merges provenance and keeps the first catalog selector", async (t) => {
    const first = "https://one.test/sources.json";
    const second = "https://two.test/sources.json";
    const client = new PackageCatalogClient({
      fetchImpl: createFetch(t, {
        [first]: ["owner/package@1.0.0"],
        [second]: ["https://github.com/owner/package.git#branch:Next"],
      }),
      packageManager: createPackageManager(t),
      storage: createStorage(),
    });
    const catalog = await client.loadAll([first, second], { refresh: true });
    assert.equal(catalog.packages.length, 1);
    assert.equal(catalog.packages[0].installSource, "owner/package@1.0.0");
    assert.deepEqual(catalog.packages[0].catalogSources, [first, second]);
    assert.equal(catalog.packages[0].selectorConflict, true);
  });

  it("loads the complete branch list lazily and caches it", async (t) => {
    const catalogUrl = "https://catalog.test/sources.json";
    const packageManager = createPackageManager(t);
    const client = new PackageCatalogClient({
      fetchImpl: createFetch(t, { [catalogUrl]: ["owner/package"] }),
      packageManager,
      storage: createStorage(),
    });
    const pack = await client.loadAll([catalogUrl], { refresh: true }).then((catalog) => {
      assert.equal(catalog.packages[0].refs.branches, null);
      return client.loadBranches(catalog.packages[0]);
    });
    assert.deepEqual(
      pack.refs.branches.map(({ name }) => name),
      ["main", "Next"],
    );
    assert.ok(packageManager.runCatalogGit.mock.calls.at(-1).arguments[0].includes("refs/heads/*"));
  });

  it("preserves featured policy when a catalog source falls back to its cached entries", function () {
    const catalogUrl = "https://catalog.test/sources.json";
    const client = new PackageCatalogClient({ storage: createStorage() });
    const [record] = client.mergeCatalogs([{ url: catalogUrl, error: new Error("offline") }], {
      packages: {
        "github.com/owner/package": {
          originKey: "github.com/owner/package",
          repository: "owner/package",
          installSource: "owner/package",
          catalogSources: [catalogUrl],
          featured: true,
        },
      },
    });

    assert.equal(record.featured, true);
  });

  it("keeps the previous hydrated record as stale when a repository refresh fails", async (t) => {
    const catalogUrl = "https://catalog.test/sources.json";
    const storage = createStorage();
    let sha = SHA_1;
    let failManifest = false;
    const packageManager = createPackageManager(t);
    packageManager.runCatalogGit.mock.mockImplementation(() =>
      Promise.resolve({
        stdout: ["ref: refs/heads/main\tHEAD", `${sha}\tHEAD`, `${sha}\trefs/tags/v1.0.0`].join(
          "\n",
        ),
      }),
    );
    const fetchImpl = t.mock.fn((url) => {
      if (url === catalogUrl) return Promise.resolve(textResponse(200, ["owner/package"]));
      if (failManifest) return Promise.resolve(textResponse(404, "missing"));
      return Promise.resolve(
        textResponse(200, {
          name: "sample-package",
          version: "1.0.0",
          repository: "owner/package",
          engines: { lumine: "*" },
        }),
      );
    });
    const client = new PackageCatalogClient({ fetchImpl, packageManager, storage });

    const catalog = await client.loadAll([catalogUrl], { refresh: true }).then(() => {
      sha = SHA_2;
      failManifest = true;
      return client.loadAll([catalogUrl], { refresh: true });
    });
    assert.equal(catalog.packages[0].name, "sample-package");
    assert.equal(catalog.packages[0].status, "stale");
    assert.ok(catalog.packages[0].error.includes("does not contain"));
  });

  it("keeps a renderable origin-based error record when first hydration fails", async (t) => {
    const catalogUrl = "https://catalog.test/sources.json";
    const client = new PackageCatalogClient({
      fetchImpl: t.mock.fn((url) =>
        Promise.resolve(
          url === catalogUrl
            ? textResponse(200, ["owner/broken-package"])
            : textResponse(404, "missing"),
        ),
      ),
      packageManager: createPackageManager(t),
      storage: createStorage(),
    });

    const catalog = await client.loadAll([catalogUrl], { refresh: true });
    assert.partialDeepStrictEqual(catalog.packages[0], {
      name: "broken-package",
      originKey: "github.com/owner/broken-package",
      unverifiedName: true,
      status: "error",
    });
  });

  it("rejects more than 2000 unique origins before hydration", async (t) => {
    const catalogUrl = "https://catalog.test/sources.json";
    const sources = Array.from({ length: 2001 }, (_value, index) => `owner/package-${index}`);
    const client = new PackageCatalogClient({
      fetchImpl: createFetch(t, { [catalogUrl]: sources }),
      packageManager: createPackageManager(t),
      storage: createStorage(),
    });
    await client.loadAll([catalogUrl], { refresh: true }).then(
      () => Promise.reject(new Error("expected rejection")),
      (error) => assert.ok(error.message.includes("safety limit")),
    );
  });

  describe("refresh cancellation during Git commands", () => {
    const catalogUrl = "https://catalog.test/index.json";
    const refs = {
      stdout: ["ref: refs/heads/main\tHEAD", `${SHA_1}\tHEAD`, `${SHA_1}\trefs/tags/v1.0.0`].join(
        "\n",
      ),
    };

    function holdRun(signal, release, didAbort) {
      const interrupt = Promise.withResolvers();
      const abort = () => {
        didAbort();
        interrupt.reject(signal.reason);
      };
      signal?.addEventListener("abort", abort, { once: true });
      return Promise.race([release, interrupt.promise]).finally(() => {
        signal?.removeEventListener("abort", abort);
      });
    }

    it("interrupts active ref lookups, leaving Git capacity for another refresh", async (t) => {
      const secondUrl = "https://other.catalog.test/index.json";
      const held = Array.from(
        { length: GIT_CONCURRENCY },
        (_entry, index) => `owner/held-${index}`,
      );
      const firstController = new AbortController();
      const secondController = new AbortController();
      const release = Promise.withResolvers();
      const interrupted = t.mock.fn();
      const onRecord = t.mock.fn();
      const signals = [];
      const packageManager = {
        runCatalogGit: t.mock.fn((args, { signal }) => {
          assert.equal(args[0], "ls-remote");
          if (args.some((arg) => arg.includes("/owner/held-"))) {
            signals.push(signal);
            return holdRun(signal, release.promise, interrupted);
          }
          assert.equal(signal, secondController.signal);
          return Promise.resolve(refs);
        }),
      };
      const client = new PackageCatalogClient({
        packageManager,
        storage: createStorage(),
        fetchImpl: createFetch(t, {
          [catalogUrl]: [
            createSnapshot({ name: "completed-package", repository: "owner/completed" }),
            ...held,
          ],
          [secondUrl]: ["owner/package"],
        }),
      });
      const first = client.loadAll([catalogUrl], {
        refresh: true,
        signal: firstController.signal,
        onRecord,
      });
      let second;

      try {
        await conditionPromise(() => signals.length === GIT_CONCURRENCY);
        assert.equal(
          signals.every((signal) => signal === firstController.signal),
          true,
        );
        assert.deepEqual(
          onRecord.mock.calls.map((call) => call.arguments).map(([pack]) => pack.name),
          ["completed-package"],
        );
        second = client.loadAll([secondUrl], { refresh: true, signal: secondController.signal });
        await conditionPromise(() => client.gitQueue.pending.length === 1);
        assert.equal(packageManager.runCatalogGit.mock.callCount(), GIT_CONCURRENCY);

        firstController.abort();
        assert.equal(interrupted.mock.callCount(), GIT_CONCURRENCY);
        if (interrupted.mock.callCount() !== GIT_CONCURRENCY) return;
        const [cancelled, completed] = await Promise.all([first, second]);

        assert.equal(cancelled.cancelled, true);
        assert.deepEqual(
          cancelled.packages.map(({ name }) => name),
          ["completed-package"],
        );
        assert.equal(secondController.signal.aborted, false);
        assert.deepEqual(
          completed.packages.map(({ name }) => name),
          ["sample-package"],
        );
        assert.deepEqual(client.readCache().catalogSources, [secondUrl]);
      } finally {
        release.resolve(refs);
        await Promise.all([first, second]);
      }
    });

    it("interrupts the extra ref lookup required for a branch selector", async (t) => {
      const controller = new AbortController();
      const release = Promise.withResolvers();
      const interrupted = t.mock.fn();
      const packageManager = {
        runCatalogGit: t.mock.fn((args, { signal }) => {
          if (args.includes("--symref")) return Promise.resolve(refs);
          assert.ok(args.includes("refs/heads/feature"));
          return holdRun(signal, release.promise, interrupted);
        }),
      };
      const fetchImpl = createFetch(t, { [catalogUrl]: ["owner/package#branch:feature"] });
      const client = new PackageCatalogClient({
        packageManager,
        storage: createStorage(),
        fetchImpl,
      });
      const refresh = client.loadAll([catalogUrl], { refresh: true, signal: controller.signal });

      try {
        await conditionPromise(() => packageManager.runCatalogGit.mock.callCount() === 2);
        const [args, options] = packageManager.runCatalogGit.mock.calls.at(-1).arguments;
        assert.equal(args[0], "ls-remote");
        assert.equal(options.signal, controller.signal);
        controller.abort();
        assert.equal(interrupted.mock.callCount(), 1);
        if (!(interrupted.mock.callCount() > 0)) return;

        const cancelled = await refresh;
        assert.equal(cancelled.cancelled, true);
        assert.deepEqual(cancelled.packages, []);
        assert.equal(fetchImpl.mock.callCount(), 1);
      } finally {
        release.resolve({ stdout: `${SHA_1}\trefs/heads/feature` });
        await refresh;
      }
    });

    it("cleans up an interrupted manifest checkout after its Git process closes", async (t) => {
      const controller = new AbortController();
      const release = Promise.withResolvers();
      const interrupted = t.mock.fn();
      const packageManager = {
        runCatalogGit: t.mock.fn((args, { signal }) => {
          if (args[0] === "ls-remote") return Promise.resolve(refs);
          if (args[0] === "fetch") {
            signal.addEventListener("abort", interrupted, { once: true });
            return release.promise.finally(() => signal.removeEventListener("abort", interrupted));
          }
          return Promise.resolve({ stdout: "" });
        }),
      };
      const fetchImpl = createFetch(t, { [catalogUrl]: ["https://git.example/owner/package"] });
      const client = new PackageCatalogClient({
        packageManager,
        storage: createStorage(),
        fetchImpl,
      });
      const refresh = client.loadAll([catalogUrl], { refresh: true, signal: controller.signal });

      try {
        await conditionPromise(() => packageManager.runCatalogGit.mock.callCount() === 4);
        const calls = packageManager.runCatalogGit.mock.calls.map((call) => call.arguments);
        assert.deepEqual(
          calls.map(([[command]]) => command),
          ["ls-remote", "init", "remote", "fetch"],
        );
        assert.equal(
          calls.every(([, options]) => options.signal === controller.signal),
          true,
        );
        const [args, { cwd }] = calls[3];
        assert.deepEqual(args, ["fetch", "--depth", "1", "origin", SHA_1]);
        assert.equal(fs.existsSync(cwd), true);

        controller.abort();
        assert.equal(interrupted.mock.callCount(), 1);
        await flushMicrotasks();
        assert.equal(fs.existsSync(cwd), true);
        release.reject(new DOMException("Git process closed", "AbortError"));
        const cancelled = await refresh;

        assert.equal(cancelled.cancelled, true);
        assert.deepEqual(cancelled.packages, []);
        assert.equal(packageManager.runCatalogGit.mock.callCount(), 4);
        assert.equal(fs.existsSync(cwd), false);
        assert.equal(fetchImpl.mock.callCount(), 1);
      } finally {
        release.resolve({ stdout: "" });
        await refresh;
      }
    });
  });

  it("hydrates and persists an index of 1000 repositories with bounded host concurrency", async (t) => {
    const catalogUrl = "https://catalog.test/sources.json";
    const sources = Array.from({ length: 1000 }, (_value, index) => `owner/package-${index}`);
    const storage = createStorage();
    let activeGit = 0;
    let activeHttp = 0;
    let maximumGit = 0;
    let maximumHttp = 0;
    let finalProgress = null;
    const packageManager = {
      runCatalogGit: t.mock.fn(() => {
        activeGit++;
        maximumGit = Math.max(maximumGit, activeGit);
        return Promise.resolve().then(() => {
          activeGit--;
          return {
            stdout: [
              "ref: refs/heads/main\tHEAD",
              `${SHA_1}\tHEAD`,
              `${SHA_1}\trefs/tags/v1.0.0`,
            ].join("\n"),
          };
        });
      }),
    };
    const fetchImpl = t.mock.fn((url) => {
      activeHttp++;
      maximumHttp = Math.max(maximumHttp, activeHttp);
      return Promise.resolve().then(() => {
        activeHttp--;
        if (url === catalogUrl) return textResponse(200, sources);
        const match = url.match(/\/owner\/(package-\d+)\//);
        return textResponse(200, {
          name: match[1],
          version: "1.0.0",
          repository: `owner/${match[1]}`,
          engines: { lumine: "*" },
        });
      });
    });
    const client = new PackageCatalogClient({
      fetchImpl,
      packageManager,
      storage,
    });

    const catalog = await client
      .loadAll([catalogUrl], {
        refresh: true,
        onProgress(progress) {
          finalProgress = progress;
        },
      })
      .then((catalog) => {
        assert.equal(catalog.packages.length, 1000);
        assert.deepEqual(finalProgress, { processed: 1000, total: 1000, errors: 0 });
        assert.ok(maximumGit <= 8);
        assert.ok(maximumHttp <= 8);
        return new PackageCatalogClient({ storage }).loadAll([catalogUrl], {
          cacheOnly: true,
        });
      });
    assert.equal(catalog.packages.length, 1000);
  });

  it("loads README lazily at the exact SHA and reuses its bounded cache", async (t) => {
    const storage = createStorage();
    const mockResult = Promise.resolve(textResponse(200, "# Exact README"));
    const fetchImpl = t.mock.fn(() => mockResult);
    const client = new PackageCatalogClient({ fetchImpl, storage });
    const pack = {
      originKey: "github.com/owner/package",
      repository: "owner/package",
      resolvedSha: SHA_1,
    };
    const readme = await client.loadReadme(pack).then((readme) => {
      assert.equal(readme.body, "# Exact README");
      assert.ok(fetchImpl.mock.calls.at(-1).arguments[0].includes(`/${SHA_1}/README.md`));
      fetchImpl.mock.resetCalls();
      return client.loadReadme(pack);
    });
    assert.equal(readme.body, "# Exact README");
    assert.equal(fetchImpl.mock.callCount(), 0);
  });

  it("caches the own license and third-party notices separately at the exact commit", async (t) => {
    const storage = createStorage();
    const fetchImpl = t.mock.fn((url) =>
      Promise.resolve(
        textResponse(
          200,
          url.endsWith("/THIRD_PARTY_NOTICES") ? "Inherited terms" : "Own MIT terms",
        ),
      ),
    );
    const client = new PackageCatalogClient({ fetchImpl, storage });
    const pack = {
      originKey: "github.com/owner/package",
      repository: "owner/package",
      resolvedSha: SHA_1,
    };
    const license = await client.loadLicense(pack);
    const notices = await client.loadThirdPartyNotices(pack);
    assert.equal(license.body, "Own MIT terms");
    assert.equal(notices.body, "Inherited terms");
    assert.equal(license.source, `https://github.com/owner/package/blob/${SHA_1}/LICENSE`);
    assert.equal(
      notices.source,
      `https://github.com/owner/package/blob/${SHA_1}/THIRD_PARTY_NOTICES`,
    );
    assert.equal(fetchImpl.mock.callCount(), 2);
    fetchImpl.mock.resetCalls();
    assert.equal((await client.loadLicense(pack)).body, license.body);
    assert.equal((await client.loadThirdPartyNotices(pack)).body, notices.body);
    assert.equal(fetchImpl.mock.callCount(), 0);
    await client.loadThirdPartyNotices({ ...pack, resolvedSha: SHA_2 });
    assert.ok(fetchImpl.mock.calls.at(-1).arguments[0].includes(`/${SHA_2}/THIRD_PARTY_NOTICES`));
  });

  it("reports absent third-party notices without substituting the own license", async (t) => {
    const mockResult2 = Promise.resolve(textResponse(404, ""));
    const fetchImpl = t.mock.fn(() => mockResult2);
    const client = new PackageCatalogClient({ fetchImpl, storage: createStorage() });
    const notices = await client.loadThirdPartyNotices({
      originKey: "github.com/owner/package",
      repository: "owner/package",
      resolvedSha: SHA_1,
    });
    assert.equal(notices, null);
    assert.equal(fetchImpl.mock.callCount(), 1);
    assert.ok(fetchImpl.mock.calls.at(-1).arguments[0].includes("/THIRD_PARTY_NOTICES"));
  });

  it("enforces queue and per-host concurrency", async () => {
    const queue = new TaskQueue(3, 2);
    let active = 0;
    let maximum = 0;
    let releaseTasks;
    const tasksMayFinish = new Promise((resolve) => {
      releaseTasks = resolve;
    });
    const tasks = Array.from({ length: 8 }, () =>
      queue.add(async () => {
        active++;
        maximum = Math.max(maximum, active);
        await tasksMayFinish;
        active--;
      }, "same-host"),
    );
    await conditionPromise(() => active === 2);
    releaseTasks();
    await Promise.all(tasks);
    assert.equal(maximum, 2);
  });

  it("retries transient HTTP failures with bounded backoff", async (t) => {
    let attempts = 0;
    const client = new PackageCatalogClient({
      fetchImpl: t.mock.fn(() => {
        attempts++;
        return Promise.resolve(
          attempts === 1 ? textResponse(500, "temporary") : textResponse(200, "ready"),
        );
      }),
      storage: createStorage(),
      delay: () => Promise.resolve(),
    });

    const body = await client.requestText("https://catalog.test/sources.json", { maxBytes: 1024 });
    assert.equal(body, "ready");
    assert.equal(attempts, 2);
  });

  it("parses a JSON manifest as JSON rather than as CoffeeScript", async (t) => {
    const template = "{{ start.row }}{% if n > 1 %} #{{ n }}{% endif %}";
    const fetchImpl = t.mock.fn((url) =>
      Promise.resolve(
        url.endsWith("/package.json")
          ? textResponse(200, {
              name: "sample-package",
              version: "1.0.0",
              repository: "owner/package",
              engines: { lumine: "*" },
              configSchema: { custom: { type: "string", default: template } },
            })
          : textResponse(404, "not found"),
      ),
    );
    const client = new PackageCatalogClient({ fetchImpl, storage: createStorage() });

    const metadata = await client.fetchManifest(
      { originKey: "github.com/owner/package", repository: "owner/package" },
      SHA_1,
      null,
    );
    assert.equal(metadata.configSchema.custom.default, template);
  });

  it("parses a CSON manifest through the CSON parser", async (t) => {
    const fetchImpl = t.mock.fn((url) =>
      Promise.resolve(
        url.endsWith("/package.cson")
          ? textResponse(200, 'name: "sample-package"\nversion: "1.0.0"\n')
          : textResponse(404, "not found"),
      ),
    );
    const client = new PackageCatalogClient({ fetchImpl, storage: createStorage() });

    const metadata = await client.fetchManifest(
      { originKey: "github.com/owner/package", repository: "owner/package" },
      SHA_1,
      null,
    );
    assert.deepEqual(metadata, { name: "sample-package", version: "1.0.0" });
  });
});
