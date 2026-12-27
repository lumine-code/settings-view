const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { isDeepStrictEqual } = require("node:util");
const fs = require("node:fs");
const os = require("os");
const path = require("path");
const { BufferedProcess } = require("lumine");
const PackageManager = require("../../lib/catalog/package-manager");
const installation = require("../../lib/catalog/installation-tools");

function removeFixture(directory) {
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
}

describe("PackageManager", function () {
  let packageManager;

  beforeEach(function () {
    packageManager = new PackageManager();
  });

  it("uses the editor's spelling for package acronyms and GitHub", () => {
    assert.equal(packageManager.getPackageTitle({ name: "github-api-css" }), "GitHub API CSS");
    assert.equal(packageManager.getPackageTitle({ name: "myHTTPTool" }), "My H T T P Tool");
  });

  it("uses the current editor's installer without resolving private source paths", () => {
    if (lumine.packages.getInstallationTools)
      assert.equal(installation, lumine.packages.getInstallationTools());
    assert.equal(typeof installation.source.parsePackageSource, "function");
    assert.equal(typeof installation.validatePackageMetadata, "function");
    assert.equal(typeof installation.InstallationService, "function");
    assert.equal(typeof installation.git.createGitExec, "function");
  });

  describe("::runProcess() cancellation", function () {
    it("does not start a process when its signal is already aborted", async function (testContext) {
      const start = testContext.mock.method(BufferedProcess.prototype, "start", function () {
        queueMicrotask(() => this.exit(0));
      });
      const signal = AbortSignal.abort();

      await assert.rejects(packageManager.runProcess("git", ["ls-remote"], { signal }), {
        name: "AbortError",
      });
      assert.equal(start.mock.callCount(), 0);
    });

    it("kills only the aborted process and ignores late aborts after success", async function (testContext) {
      const processes = [];
      testContext.mock.method(BufferedProcess.prototype, "start", function () {
        processes.push(this);
      });
      const kill = testContext.mock.method(BufferedProcess.prototype, "kill", () => {});
      const first = new AbortController();
      const second = new AbortController();
      const cwd = os.tmpdir();
      const aborted = packageManager.runProcess("git", ["ls-remote"], {
        cwd,
        signal: first.signal,
      });
      const surviving = packageManager.runProcess("git", ["ls-remote"], {
        cwd,
        signal: second.signal,
      });
      const [abortedProcess, survivingProcess] = processes;

      first.abort();
      abortedProcess.exit(0);
      await assert.rejects(aborted, { name: "AbortError" });
      assert.equal(kill.mock.callCount(), 1);
      assert.equal(kill.mock.calls.at(-1).this, abortedProcess);

      assert.deepEqual(survivingProcess.options, { cwd });
      survivingProcess.stdout("refs\n");
      survivingProcess.exit(0);
      assert.deepEqual(await surviving, { code: 0, stdout: "refs\n", stderr: "" });
      second.abort();
      assert.equal(kill.mock.callCount(), 1);
    });
  });

  describe("::runCatalogGit()", function () {
    const tick = require("../../spec/helpers/test-timers")();
    let create, launches;

    beforeEach(function (testContext) {
      launches = [];
      create = testContext.mock.method(
        installation.git,
        "createGitExec",
        () => (args, cwd, options) => {
          const close = Promise.withResolvers();
          launches.push({ args, cwd, options, close });
          return close.promise;
        },
      );
    });

    it("does not start Git for an already cancelled request", async function () {
      await assert.rejects(
        packageManager.runCatalogGit(["ls-remote"], { signal: AbortSignal.abort() }),
        { name: "AbortError" },
      );
      assert.equal(create.mock.callCount(), 0);
    });

    it("waits for the owned Git process to close after cancelling just that request", async function () {
      const first = new AbortController();
      const second = new AbortController();
      const args = ["ls-remote", "--symref", "https://example.test/owner/package.git", "HEAD"];
      const cwd = os.tmpdir();
      let settled = false;
      const cancelled = packageManager
        .runCatalogGit(args, { cwd, signal: first.signal })
        .catch((error) => {
          settled = true;
          return error;
        });
      const surviving = packageManager.runCatalogGit(args, { cwd, signal: second.signal });
      const [abortedProcess, survivingProcess] = launches;

      assert.deepEqual(globalThis.callArgs(create), [["git"], ["git"]]);
      assert.deepEqual(abortedProcess.args, args);
      assert.equal(abortedProcess.cwd, cwd);
      assert.equal(abortedProcess.options.killSignal, "SIGKILL");
      first.abort();
      await flushMicrotasks();
      assert.equal(abortedProcess.options.signal.aborted, true);
      assert.equal(survivingProcess.options.signal.aborted, false);
      assert.equal(settled, false);

      abortedProcess.close.reject(new Error("Git process closed"));
      assert.equal((await cancelled).name, "AbortError");
      survivingProcess.close.resolve({ exitCode: 0, stdout: "refs\n", stderr: "" });
      assert.deepEqual(await surviving, { code: 0, stdout: "refs\n", stderr: "" });

      second.abort();
      tick(30_000);
      assert.equal(survivingProcess.options.signal.aborted, false);
    });

    it("keeps a timeout distinct from a later cancellation and waits for close", async function () {
      const controller = new AbortController();
      let settled = false;
      const fetching = packageManager
        .runCatalogGit(["fetch", "origin"], { timeoutMs: 42, signal: controller.signal })
        .catch((error) => {
          settled = true;
          return error;
        });
      const [process] = launches;
      tick(41);
      assert.equal(process.options.signal.aborted, false);
      tick(1);
      controller.abort();
      await flushMicrotasks();
      assert.equal(process.options.signal.aborted, true);
      assert.equal(settled, false);

      process.close.reject(new Error("Git process closed"));
      const error = await fetching;
      assert.equal(error.name, "Error");
      assert.equal(error.message, "git timed out after 42ms.");
    });

    it("retains command output on a nonzero exit", async function () {
      const running = packageManager.runCatalogGit(["ls-remote"]);
      const [process] = launches;
      process.close.resolve({ exitCode: 128, stdout: "output", stderr: "git failed" });
      await assert.rejects(running, {
        message: "git failed",
        stdout: "output",
        stderr: "git failed",
      });
    });
  });

  describe("::isPackageInstalled()", function () {
    it("returns false when a package is not installed", () =>
      assert.equal(packageManager.isPackageInstalled("some-package"), false));

    it("returns true when a package is loaded", function (testContext) {
      testContext.mock.method(lumine.packages, "isPackageLoaded", () => true);
      assert.equal(packageManager.isPackageInstalled("some-package"), true);
    });

    it("returns true when a package is disabled", function (testContext) {
      const getAvailablePackageResult = { name: "some-package" };
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackage",
        () => getAvailablePackageResult,
      );
      assert.equal(packageManager.isPackageInstalled("some-package"), true);
    });
  });

  describe("::getLocalPackages()", function () {
    let [configDirPath, devPackagesPath, bundledPackagesPath] = [];

    beforeEach(function (testContext) {
      configDirPath = path.join(os.tmpdir(), "settings-view-config");
      devPackagesPath = path.join(configDirPath, "packages-dev");
      bundledPackagesPath = path.join(path.sep, "app", "packages");
      const getConfigDirPathResult = configDirPath;
      testContext.mock.method(lumine, "getConfigDirPath", () => getConfigDirPathResult);
    });

    // A descriptor shaped like the ones PackageManager::scanAvailablePackages
    // produces: one per directory, carrying the tier it was found in.
    function descriptor(tier, directory, dirname, metadata = {}) {
      return {
        name: metadata.name || dirname,
        dirname,
        path: path.join(directory, dirname),
        tier,
        isBundled: tier === "bundled",
        metadata,
        nameSource: metadata.name ? "manifest" : "dirname",
        isWinner: true,
      };
    }

    function availablePackages(testContext, ...packs) {
      const getAvailablePackagesResult = packs;
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackages",
        () => getAvailablePackagesResult,
      );
    }

    it("files a package found in the bundled directory under core", function (testContext) {
      // Running in dev mode from a source checkout, every packages/ entry
      // reports isBundled: false; the directory it was found in still says
      // what it is.
      availablePackages(testContext, descriptor("bundled", bundledPackagesPath, "tree-view"));

      const packages = packageManager.getLocalPackages();
      assert.deepEqual(
        packages.core.map((p) => p.name),
        ["tree-view"],
      );
      assert.deepEqual(
        packages.user.map((p) => p.name),
        [],
      );
    });

    it("files a installed package under user", function (testContext) {
      availablePackages(
        testContext,
        descriptor("installed", path.join(configDirPath, "packages"), "some-installed-package"),
      );

      const packages = packageManager.getLocalPackages();
      assert.deepEqual(
        packages.user.map((p) => p.name),
        ["some-installed-package"],
      );
      assert.deepEqual(packages.core, []);
    });

    it("files a dev override of a bundled name under dev and keeps the shadowed bundled entry", function (testContext) {
      const shadowedBundled = descriptor("bundled", bundledPackagesPath, "tree-view");
      shadowedBundled.isWinner = false;
      shadowedBundled.shadowedBy = {
        name: "tree-view",
        dirname: "tree-view",
        path: path.join(devPackagesPath, "tree-view"),
        tier: "dev",
      };
      availablePackages(
        testContext,
        descriptor("dev", devPackagesPath, "tree-view"),
        shadowedBundled,
      );

      const packages = packageManager.getLocalPackages();
      assert.deepEqual(
        packages.dev.map((p) => p.name),
        ["tree-view"],
      );
      assert.deepEqual(
        packages.core.map((p) => p.name),
        ["tree-view"],
      );
      assert.equal(packages.core[0].isShadowed, true);
      assert.equal(packages.core[0].shadowedBy.tier, "dev");
    });

    it("files a git-sourced package under git", function (testContext) {
      availablePackages(
        testContext,
        descriptor("installed", path.join(configDirPath, "packages"), "git-package", {
          name: "git-package",
          apmInstallSource: { type: "git" },
        }),
      );

      const packages = packageManager.getLocalPackages();
      assert.deepEqual(
        packages.git.map((p) => p.name),
        ["git-package"],
      );
    });

    it("keeps a legacy Git install active but warns when its receipt has no origin", function (testContext) {
      availablePackages(
        testContext,
        descriptor("installed", path.join(configDirPath, "packages"), "legacy-package", {
          name: "legacy-package",
          repository: "owner/legacy-package",
          apmInstallSource: { type: "git", source: "owner/legacy-package", sha: "abc123" },
        }),
      );

      const packages = packageManager.getLocalPackages();
      assert.ok(packages.git[0].originWarning.includes("missing or mismatched"));
    });

    it("records the directory a package lives in, whatever the package is called", function (testContext) {
      availablePackages(
        testContext,
        descriptor("bundled", bundledPackagesPath, "tree-view"),
        descriptor("installed", path.join(configDirPath, "packages"), "installed-as-other", {
          name: "some-installed-package",
        }),
      );

      const packages = packageManager.getLocalPackages();
      assert.equal(packages.core[0].directoryName, "tree-view");
      assert.equal(packages.user[0].name, "some-installed-package");
      assert.equal(packages.user[0].directoryName, "installed-as-other");
    });

    it("lists every directory providing one name, marking the copies that do not load", function (testContext) {
      const stale = descriptor("installed", path.join(configDirPath, "packages"), "zz-old-copy", {
        name: "duplicated-package",
      });
      stale.isWinner = false;
      stale.shadowedBy = {
        name: "duplicated-package",
        dirname: "duplicated-package",
        path: path.join(configDirPath, "packages", "duplicated-package"),
        tier: "installed",
      };
      availablePackages(
        testContext,
        descriptor("installed", path.join(configDirPath, "packages"), "duplicated-package"),
        stale,
      );

      const packages = packageManager.getLocalPackages();
      assert.deepEqual(
        packages.user.map((pack) => pack.directoryName),
        ["duplicated-package", "zz-old-copy"],
      );
      assert.deepEqual(
        packages.user.map((pack) => pack.isShadowed),
        [false, true],
      );
    });
  });

  describe("::getInstalled()", function () {
    beforeEach(function (testContext) {
      const configDirPath = path.join(os.tmpdir(), "settings-view-config");
      const getConfigDirPathResult2 = configDirPath;
      testContext.mock.method(lumine, "getConfigDirPath", () => getConfigDirPathResult2);

      // More than one batch (BATCH_SIZE = 20) so the async path exercises its
      // yield-between-chunks loop rather than only the single-batch fast path.
      const packs = [];
      for (let i = 0; i < 45; i++) {
        packs.push({
          name: `installed-${i}`,
          dirname: `installed-${i}`,
          path: path.join(configDirPath, "packages", `installed-${i}`),
          tier: "installed",
          isBundled: false,
          metadata: { name: `installed-${i}` },
          isWinner: true,
        });
      }
      const getAvailablePackagesResult2 = packs;
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackages",
        () => getAvailablePackagesResult2,
      );
      const loadAvailablePackageIndexResult = { copies: packs };
      testContext.mock.method(
        lumine.packages,
        "loadAvailablePackageIndex",
        async () => loadAvailablePackageIndexResult,
      );
    });

    it("resolves to the same structure the synchronous getLocalPackages() returns", async () => {
      const sync = packageManager.getLocalPackages();
      const installed = await packageManager.getInstalled();
      assert.deepEqual(installed, sync);
      assert.equal(installed.user.length, 45);
    });
  });

  describe("::getFeatured()", () =>
    it("does not query a package registry", async () => {
      const packages = await packageManager.getFeatured();
      assert.deepEqual(packages, []);
    }));

  describe("::findInstalledPackageByOrigin()", function () {
    it("finds a installed install under its previous package name and ignores built-ins", function (testContext) {
      const getLocalPackagesResult = {
        dev: [],
        user: [
          {
            name: "old-package-name",
            repository: "https://github.com/owner/repo",
          },
        ],
        git: [],
        core: [
          {
            name: "built-in",
            repository: "https://github.com/owner/builtin",
            packageKind: "builtin",
          },
        ],
      };
      testContext.mock.method(packageManager, "getLocalPackages", () => getLocalPackagesResult);

      assert.equal(
        packageManager.findInstalledPackageByOrigin("github.com/owner/repo").name,
        "old-package-name",
      );
      assert.equal(packageManager.findInstalledPackageByOrigin("github.com/owner/builtin"), null);
      assert.equal(packageManager.getLocalPackages.mock.callCount(), 1);
    });
  });

  describe("::install()", function () {
    it("fails for invalid repository names", async (testContext) => {
      const installCallback = testContext.mock.fn();
      packageManager.install({ name: "something" }, installCallback);

      await conditionPromise(() => installCallback.mock.callCount() === 1);

      const installError = installCallback.mock.calls[0].arguments[0];
      assert.equal(installError.packageInstallError, true);
      assert.ok(installError.message.includes("owner/repo"));
    });

    it("installs GitHub packages with names different from the repo name", async (testContext) => {
      const installCallback = testContext.mock.fn();
      testContext.mock.method(packageManager, "emitPackageEvent");
      // Activation happens once inside installGitHubPackage's afterSwap hook, not
      // in install(); a second activatePackage here would double-activate.
      const activatePackageResult = Promise.resolve();
      testContext.mock.method(lumine.packages, "activatePackage", () => activatePackageResult);
      const installGitHubPackageResult = Promise.resolve({
        name: "real-package-name",
        version: "1.0.0",
        apmInstallSource: { type: "git", source: "user/repo", sha: "abc123" },
      });
      testContext.mock.method(
        packageManager,
        "installGitHubPackage",
        () => installGitHubPackageResult,
      );

      packageManager.install({ name: "user/repo" }, installCallback);

      await conditionPromise(() => installCallback.mock.callCount() === 1);

      assert.equal(installCallback.mock.calls[0].arguments.length, 0);
      // install() does not activate (installGitHubPackage is stubbed here, so
      // its afterSwap never runs) — proving activation isn't done twice.
      assert.equal(lumine.packages.activatePackage.mock.callCount(), 0);
      const installed = packageManager.emitPackageEvent.mock.calls.find(
        (call) => call.arguments[0] === "installed",
      );
      assert.equal(installed.arguments[1].name, "real-package-name");
    });

    it("emits an installed event with a copy of the pack including package metadata", async (testContext) => {
      const installCallback = testContext.mock.fn();
      const originalPackObject = { name: "user/repo", otherData: { will: "beCopied" } };
      testContext.mock.method(lumine.packages, "activatePackage", () => {});
      testContext.mock.method(packageManager, "emitPackageEvent", () => {});
      const installGitHubPackageResult2 = Promise.resolve({
        name: "real-package-name",
        moreInfo: "yep",
        apmInstallSource: { type: "git", source: "user/repo", sha: "abc123" },
      });
      testContext.mock.method(
        packageManager,
        "installGitHubPackage",
        () => installGitHubPackageResult2,
      );

      packageManager.install(originalPackObject, installCallback);

      await conditionPromise(() => installCallback.mock.callCount() === 1);

      let installEmittedCount = 0;
      for (let call of packageManager.emitPackageEvent.mock.calls) {
        if (call.arguments[0] === "installed") {
          assert.notDeepEqual(call.arguments[1], originalPackObject);
          assert.deepEqual(call.arguments[1].moreInfo, "yep");
          assert.equal(call.arguments[1].otherData, originalPackObject.otherData);
          installEmittedCount++;
        }
      }
      assert.equal(installEmittedCount, 1);
    });
  });

  describe("::update()", function () {
    it("fails for non-GitHub packages", async (testContext) => {
      const updateCallback = testContext.mock.fn();

      packageManager.update({ name: "foo" }, "1.0.0", updateCallback);

      await conditionPromise(() => updateCallback.mock.callCount() === 1);

      const updateError = updateCallback.mock.calls[0].arguments[0];
      assert.equal(updateError.packageInstallError, true);
      assert.ok(updateError.message.includes("Only Git repository package updates"));
    });

    it("updates GitHub packages through the built-in installer", async (testContext) => {
      const updateCallback = testContext.mock.fn();
      packageManager.replaceAvailableUpdates([
        { name: "foo", repository: "user/foo", latestSha: "d".repeat(40) },
      ]);
      const installGitHubPackageResult3 = Promise.resolve({
        name: "foo",
        apmInstallSource: { type: "git", source: "user/foo", sha: "def456" },
      });
      testContext.mock.method(
        packageManager,
        "installGitHubPackage",
        () => installGitHubPackageResult3,
      );

      packageManager.update(
        {
          name: "foo",
          latestSha: "d".repeat(40),
          resolvedRef: { type: "branch", value: "main" },
          apmInstallSource: {
            type: "git",
            source: "user/foo#branch:main",
            selector: { type: "branch", value: "main" },
            updatePolicy: "branch",
            sha: "abc123",
          },
        },
        null,
        updateCallback,
      );

      await conditionPromise(() => updateCallback.mock.callCount() === 1);

      assert.equal(updateCallback.mock.calls[0].arguments.length, 0);
      assert.deepEqual(packageManager.getAvailableUpdates(), []);
      globalThis.assertCalledWith(packageManager.installGitHubPackage, {
        name: "user/foo#branch:main",
        latestSha: "d".repeat(40),
        resolvedSha: "d".repeat(40),
        resolvedRef: { type: "branch", value: "main" },
        selectedRef: { type: "branch", value: "main" },
        updatePolicy: "branch",
        apmInstallSource: {
          type: "git",
          source: "user/foo#branch:main",
          selector: { type: "branch", value: "main" },
          updatePolicy: "branch",
          sha: "abc123",
        },
      });
    });
  });

  describe("::uninstall()", function () {
    // Uninstalling removes one directory. Which directory that is comes from
    // the entry being uninstalled, never from the package's name — a name can
    // be provided by several directories.
    function installedAt(root, dirname) {
      const packagesDir = path.join(root, "packages");
      const packagePath = path.join(packagesDir, dirname);
      fs.mkdirSync(packagePath, { recursive: true });
      return packagePath;
    }

    function tempRoot(prefix) {
      return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
    }

    it("removes the package from the core.disabledPackages list when no copy is left", async (testContext) => {
      const root = tempRoot("lumine-uninstall-disabled-");
      const packagePath = installedAt(root, "something");
      lumine.config.set("core.disabledPackages", ["something"]);
      testContext.mock.method(lumine.packages, "getAvailablePackage", () => undefined);

      const uninstallCallback = testContext.mock.fn();
      await packageManager.uninstall({ name: "something", path: packagePath }, uninstallCallback);

      assert.ok(uninstallCallback.mock.callCount() > 0);
      assert.ok(!lumine.config.get("core.disabledPackages").includes("something"));
      assert.equal(fs.existsSync(packagePath), false);
      removeFixture(root);
    });

    it("awaits the core's atomic unload of an active package", async (testContext) => {
      const root = tempRoot("lumine-uninstall-active-");
      const packagePath = installedAt(root, "active-pkg");
      const getLoadedPackageResult = {
        name: "active-pkg",
        path: packagePath,
      };
      testContext.mock.method(lumine.packages, "getLoadedPackage", () => getLoadedPackageResult);
      testContext.mock.method(lumine.packages, "getPackageLifecycleState", () => "active");
      const unloadPackageResult = Promise.resolve();
      testContext.mock.method(lumine.packages, "unloadPackage", () => unloadPackageResult);
      testContext.mock.method(lumine.packages, "getAvailablePackage", () => undefined);

      const uninstallCallback = testContext.mock.fn();
      await packageManager.uninstall({ name: "active-pkg", path: packagePath }, uninstallCallback);

      globalThis.assertCalledWith(lumine.packages.unloadPackage, "active-pkg", {
        preserveModuleCache: false,
      });
      assert.ok(uninstallCallback.mock.callCount() > 0);
      assert.equal(uninstallCallback.mock.calls.at(-1).arguments[0], undefined);
      removeFixture(root);
    });

    it("leaves the loaded package alone when a shadowed copy is uninstalled", async (testContext) => {
      const root = tempRoot("lumine-uninstall-shadowed-");
      const loadedPath = installedAt(root, "duplicated-package");
      const shadowedPath = installedAt(root, "zz-old-copy");
      const getLoadedPackageResult2 = {
        name: "duplicated-package",
        path: loadedPath,
      };
      testContext.mock.method(lumine.packages, "getLoadedPackage", () => getLoadedPackageResult2);
      testContext.mock.method(lumine.packages, "deactivatePackage", () => {});
      testContext.mock.method(lumine.packages, "unloadPackage", () => {});
      testContext.mock.method(lumine.packages, "reconcilePackage", () => {});
      const getAvailablePackageResult2 = {
        name: "duplicated-package",
        path: loadedPath,
      };
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackage",
        () => getAvailablePackageResult2,
      );

      await packageManager.uninstall({ name: "duplicated-package", path: shadowedPath });

      assert.equal(lumine.packages.deactivatePackage.mock.callCount(), 0);
      assert.equal(lumine.packages.unloadPackage.mock.callCount(), 0);
      assert.equal(lumine.packages.reconcilePackage.mock.callCount(), 0);
      assert.equal(fs.existsSync(shadowedPath), false);
      assert.equal(fs.existsSync(loadedPath), true);
      removeFixture(root);
    });

    it("loads whichever copy is left and preserves the disabled slot", async (testContext) => {
      const root = tempRoot("lumine-uninstall-promote-");
      const packagePath = installedAt(root, "search-panel");
      const bundledPath = path.join(path.sep, "app", "packages", "search-panel");
      lumine.config.set("core.disabledPackages", ["search-panel"]);
      const getLoadedPackageResult3 = {
        name: "search-panel",
        path: packagePath,
      };
      testContext.mock.method(lumine.packages, "getLoadedPackage", () => getLoadedPackageResult3);
      testContext.mock.method(lumine.packages, "getPackageLifecycleState", () => "loaded");
      const unloadPackageResult2 = Promise.resolve();
      testContext.mock.method(lumine.packages, "unloadPackage", () => unloadPackageResult2);
      const getAvailablePackageResult3 = {
        name: "search-panel",
        path: bundledPath,
        tier: "bundled",
      };
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackage",
        () => getAvailablePackageResult3,
      );
      const reconcilePackageResult = Promise.resolve(null);
      testContext.mock.method(lumine.packages, "reconcilePackage", () => reconcilePackageResult);

      await packageManager.uninstall({ name: "search-panel", path: packagePath });
      globalThis.assertCalledWith(lumine.packages.reconcilePackage, "search-panel", {
        lifecycleState: "loaded",
        packagePath,
      });
      assert.ok(lumine.config.get("core.disabledPackages").includes("search-panel"));
      removeFixture(root);
    });

    it("defers a native fallback until restart", async (testContext) => {
      const root = tempRoot("lumine-uninstall-restart-");
      const packagePath = installedAt(root, "table-editor");
      const nativeDirectory = path.join(packagePath, "node_modules", "native-fixture");
      fs.mkdirSync(nativeDirectory, { recursive: true });
      fs.writeFileSync(path.join(nativeDirectory, "binding.node"), "native fixture");
      const getLoadedPackageResult4 = {
        name: "table-editor",
        path: packagePath,
        metadata: {},
      };
      testContext.mock.method(lumine.packages, "getLoadedPackage", () => getLoadedPackageResult4);
      testContext.mock.method(lumine.packages, "getPackageLifecycleState", () => "active");
      const unloadPackageResult3 = Promise.resolve();
      testContext.mock.method(lumine.packages, "unloadPackage", () => unloadPackageResult3);
      const getAvailablePackageResult4 = {
        name: "table-editor",
        path: path.join(path.sep, "app", "packages", "table-editor"),
      };
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackage",
        () => getAvailablePackageResult4,
      );
      testContext.mock.method(lumine.packages, "reconcilePackage", () => {});
      testContext.mock.method(packageManager, "notifyRestartRequired", () => {});

      await packageManager.uninstall({ name: "table-editor", path: packagePath });

      globalThis.assertCalledWith(lumine.packages.unloadPackage, "table-editor", {
        preserveModuleCache: true,
      });
      assert.equal(lumine.packages.reconcilePackage.mock.callCount(), 0);
      globalThis.assertCalledWith(packageManager.notifyRestartRequired, "table-editor");
      removeFixture(root);
    });

    it("awaits restoration of the remaining copy before completing", async (testContext) => {
      const root = tempRoot("lumine-uninstall-bundled-");
      const packagePath = installedAt(root, "bundled-copy");
      const getLoadedPackageResult5 = {
        name: "bundled-copy",
        path: packagePath,
      };
      testContext.mock.method(lumine.packages, "getLoadedPackage", () => getLoadedPackageResult5);
      testContext.mock.method(lumine.packages, "getPackageLifecycleState", () => "loaded");
      const unloadPackageResult4 = Promise.resolve();
      testContext.mock.method(lumine.packages, "unloadPackage", () => unloadPackageResult4);
      const getAvailablePackageResult5 = {
        name: "bundled-copy",
        path: path.join(path.sep, "app", "packages", "bundled-copy"),
      };
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackage",
        () => getAvailablePackageResult5,
      );
      let finishReconcile;
      let markReconcileStarted;
      const reconcileStarted = new Promise((resolve) => (markReconcileStarted = resolve));
      testContext.mock.method(lumine.packages, "reconcilePackage", () => {
        markReconcileStarted();
        return new Promise((resolve) => (finishReconcile = resolve));
      });

      const uninstallCallback = testContext.mock.fn();
      const uninstall = packageManager.uninstall(
        { name: "bundled-copy", path: packagePath },
        uninstallCallback,
      );

      await reconcileStarted;
      assert.ok(lumine.packages.reconcilePackage.mock.callCount() > 0);
      assert.equal(uninstallCallback.mock.callCount(), 0);
      finishReconcile();
      await uninstall;
      assert.ok(uninstallCallback.mock.callCount() > 0);
      assert.equal(uninstallCallback.mock.calls.at(-1).arguments[0], undefined);
      removeFixture(root);
    });

    it("reports an uninstall failure when the remaining copy cannot be restored", async (testContext) => {
      const root = tempRoot("lumine-uninstall-throw-");
      const packagePath = installedAt(root, "broken-bundled");
      const getLoadedPackageResult6 = {
        name: "broken-bundled",
        path: packagePath,
      };
      testContext.mock.method(lumine.packages, "getLoadedPackage", () => getLoadedPackageResult6);
      testContext.mock.method(lumine.packages, "getPackageLifecycleState", () => "loaded");
      const unloadPackageResult5 = Promise.resolve();
      testContext.mock.method(lumine.packages, "unloadPackage", () => unloadPackageResult5);
      const getAvailablePackageResult6 = {
        name: "broken-bundled",
        path: path.join(path.sep, "app", "packages", "broken-bundled"),
      };
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackage",
        () => getAvailablePackageResult6,
      );
      // Built inside the fake, not ahead of it: a rejected promise created
      // before the call it answers is unhandled until the caller gets to it.
      testContext.mock.method(lumine.packages, "reconcilePackage", () =>
        Promise.reject(new Error("cannot load bundled package")),
      );

      const uninstallCallback = testContext.mock.fn();
      await packageManager.uninstall(
        { name: "broken-bundled", path: packagePath },
        uninstallCallback,
      );

      assert.ok(uninstallCallback.mock.callCount() > 0);
      assert.equal(
        uninstallCallback.mock.calls.at(-1).arguments[0].message,
        "cannot load bundled package",
      );
      removeFixture(root);
    });

    it("restores the previous lifecycle when removal fails and the package remains", async (testContext) => {
      const root = tempRoot("lumine-uninstall-remove-failure-");
      const packagePath = installedAt(root, "stubborn-package");
      const original = {
        name: "stubborn-package",
        path: packagePath,
        metadata: {},
      };
      const restored = { ...original };
      let loaded = original;
      testContext.mock.method(lumine.packages, "getLoadedPackage", () => loaded);
      testContext.mock.method(lumine.packages, "getPackageLifecycleState", () => "loaded");
      testContext.mock.method(lumine.packages, "unloadPackage", async () => (loaded = null));
      const getAvailablePackageResult7 = { path: packagePath };
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackage",
        () => getAvailablePackageResult7,
      );
      testContext.mock.method(lumine.packages, "loadPackage", () => (loaded = restored));
      const restorePackageLifecycleResult = restored;
      testContext.mock.method(
        lumine.packages,
        "restorePackageLifecycle",
        async () => restorePackageLifecycleResult,
      );
      const removePackageDirResult = Promise.reject(new Error("directory is locked"));
      testContext.mock.method(packageManager, "removePackageDir", () => removePackageDirResult);
      const uninstallCallback = testContext.mock.fn();

      await packageManager.uninstall(
        { name: "stubborn-package", path: packagePath },
        uninstallCallback,
      );

      assert.deepEqual(globalThis.callArgs(lumine.packages.restorePackageLifecycle), [
        [restored, "loaded"],
      ]);
      assert.ok(uninstallCallback.mock.callCount() > 0);
      assert.equal(uninstallCallback.mock.calls.at(-1).arguments[0].message, "directory is locked");
      removeFixture(root);
    });

    it("removes only a user package symlink and preserves its source directory", async (testContext) => {
      const root = tempRoot("lumine-uninstall-");
      const packagesDir = path.join(root, "packages");
      const sourceDir = path.join(root, "linked-package-source");
      const packagePath = path.join(packagesDir, "linked-package");
      const sourceFile = path.join(sourceDir, "keep.txt");
      fs.mkdirSync(packagesDir, { recursive: true });
      fs.mkdirSync(sourceDir, { recursive: true });
      fs.writeFileSync(sourceFile, "keep");
      fs.symlinkSync(sourceDir, packagePath, process.platform === "win32" ? "junction" : "dir");
      testContext.mock.method(lumine.packages, "getAvailablePackage", () => undefined);

      await packageManager.uninstall({ name: "linked-package", path: packagePath });

      const packageEntryExists = fs.existsSync(packagePath);
      const sourceFileExists = fs.existsSync(sourceFile);
      try {
        fs.unlinkSync(packagePath);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      removeFixture(root);

      assert.equal(packageEntryExists, false);
      assert.equal(sourceFileExists, true);
    });

    it("uninstalls a broken package link even after the source disappears", async (t) => {
      const root = tempRoot("lumine-missing-link-");
      t.after(() => removeFixture(root));
      const source = path.join(root, "gone");
      const packagePath = path.join(root, "linked-package");
      fs.mkdirSync(source);
      fs.symlinkSync(source, packagePath, process.platform === "win32" ? "junction" : "dir");
      fs.rmdirSync(source);
      assert.equal(fs.lstatSync(packagePath).isSymbolicLink(), true);
      t.mock.method(lumine.packages, "getAvailablePackage", () => undefined);
      await packageManager.uninstall({ name: "linked-package", path: packagePath });
      assert.equal(fs.lstatSync(packagePath, { throwIfNoEntry: false }), undefined);
    });
  });

  describe("::removePackageDir()", function () {
    it("removes a directory tree asynchronously, including nested folders", async () => {
      const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lumine-rm-")));
      fs.mkdirSync(path.join(dir, "node_modules", "dep", "deep"), { recursive: true });
      fs.writeFileSync(path.join(dir, "node_modules", "dep", "deep", "index.js"), "x");
      assert.equal(fs.existsSync(dir), true);

      await packageManager.removePackageDir(dir);
      assert.equal(fs.existsSync(dir), false);
    });

    it("resolves without error when the directory is already gone", async () => {
      await packageManager.removePackageDir(path.join(os.tmpdir(), "lumine-not-there-xyz"));
    });
  });

  describe("::requiresRestartForReplacement()", () => {
    it("honors the manifest boundary for persistent custom elements", () => {
      assert.equal(
        packageManager.requiresRestartForReplacement(
          { metadata: { requiresRestartOnUpdate: true } },
          path.join(os.tmpdir(), "missing-package"),
        ),
        true,
      );
      assert.equal(
        packageManager.requiresRestartForReplacement(
          { metadata: {} },
          path.join(os.tmpdir(), "missing-package"),
        ),
        false,
      );
    });

    it("also defers a flagged new generation when no loaded copy was replaced", () => {
      assert.equal(
        packageManager.shouldWaitForRestart({ requiresRestartOnUpdate: true }, { replaced: false }),
        true,
      );
      assert.equal(packageManager.shouldWaitForRestart({}, { requiresRestart: true }), true);
      assert.equal(packageManager.shouldWaitForRestart({}, { replaced: false }), false);
    });
  });

  describe("native package rollback", () => {
    const name = "settings-view-rollback-fixture";
    let root, target, trace, pack, original, observer;

    beforeEach(async (testContext) => {
      root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "settings-native-rollback-")));
      target = path.join(root, "installed-copy");
      trace = path.join(root, "teardown.log");
      pack = { name, installSource: "owner/repo", resolvedSha: "a".repeat(40) };
      const metadata = {
        name,
        version: "1.0.0",
        main: "main.js",
        repository: "owner/repo",
        engines: { lumine: "^1.0.0" },
      };
      const writeGeneration = (directory, generation) => {
        fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify(metadata));
        fs.writeFileSync(path.join(directory, "generation"), generation);
        fs.writeFileSync(
          path.join(directory, "main.js"),
          `const fs = require('node:fs');
            const path = require('node:path');
            module.exports = {
              generation: ${JSON.stringify(generation)},
              deactivate() {
                const onDisk = fs.readFileSync(path.join(__dirname, 'generation'), 'utf8');
                fs.appendFileSync(${JSON.stringify(trace)}, this.generation + ':' + onDisk + '\\n');
              },
            };`,
        );
      };
      fs.mkdirSync(target);
      writeGeneration(target, "original");
      lumine.packages.packageDirPaths.push(root);
      lumine.packages.refreshPackageIndex(target);
      original = await lumine.packages.activatePackage(name);
      const InstallationService = installation.InstallationService;
      testContext.mock.method(InstallationService.prototype, "fetchPackageFiles", async (stage) => {
        writeGeneration(stage, "candidate");
        return pack.resolvedSha;
      });
      const getLuminePackagesDirectoryResult = root;
      testContext.mock.method(
        packageManager,
        "getLuminePackagesDirectory",
        () => getLuminePackagesDirectoryResult,
      );
      const runProcessResult = { stdout: "" };
      testContext.mock.method(packageManager, "runProcess", async () => runProcessResult);
    });

    afterEach(async () => {
      observer?.dispose();
      observer = null;
      if (lumine.packages.getLoadedPackage(name)) {
        await lumine.packages.unloadPackage(name, { serialize: false });
      }
      const index = lumine.packages.packageDirPaths.indexOf(root);
      if (index >= 0) lumine.packages.packageDirPaths.splice(index, 1);
      if (root) removeFixture(root);
      lumine.packages.refreshPackageIndex(target);
    });

    it("restores the original active package after an actual unload observer rejects", async () => {
      const failure = new Error("observer failed after original unload");
      observer = lumine.packages.onDidUnloadPackage((unloaded) => {
        if (unloaded !== original) return;
        assert.ok(!lumine.packages.getLoadedPackage(name));
        throw failure;
      });

      await assert.rejects(
        packageManager.installGitHubPackage(pack),
        (
          (expected) => (error) =>
            isDeepStrictEqual(error, expected)
        )(failure),
      );

      const restored = lumine.packages.getActivePackage(name);
      assert.notEqual(restored, original);
      assert.equal(restored.path, target);
      assert.equal(restored.mainModule.generation, "original");
      assert.equal(fs.readFileSync(path.join(target, "generation"), "utf8"), "original");
    });

    it("restores the original package when an uninstall observer fails after unloading it", async () => {
      const failure = new Error("observer failed during uninstall");
      observer = lumine.packages.onDidUnloadPackage((unloaded) => {
        if (unloaded !== original) return;
        assert.ok(!lumine.packages.getLoadedPackage(name));
        throw failure;
      });
      let reported;

      await packageManager.uninstall({ name, path: target }, (error) => (reported = error));

      assert.equal(reported, failure);
      assert.equal(fs.readFileSync(path.join(target, "generation"), "utf8"), "original");
      assert.equal(lumine.packages.getActivePackage(name)?.mainModule.generation, "original");
    });

    it("deactivates the failed candidate while its own installed files are readable", async (testContext) => {
      const failure = new Error("candidate lifecycle failed after activation");
      const activate = packageManager.activateInstalledPackage.bind(packageManager);
      let candidate;
      testContext.mock.method(packageManager, "activateInstalledPackage", async (...args) => {
        candidate = await activate(...args);
        assert.equal(candidate.mainModule.generation, "candidate");
        throw failure;
      });

      await assert.rejects(
        packageManager.installGitHubPackage(pack),
        (
          (expected) => (error) =>
            isDeepStrictEqual(error, expected)
        )(failure),
      );

      assert.deepEqual(fs.readFileSync(trace, "utf8").trim().split("\n"), [
        "original:original",
        "candidate:candidate",
      ]);
      const restored = lumine.packages.getActivePackage(name);
      assert.notEqual(restored, candidate);
      assert.equal(restored.mainModule.generation, "original");
      assert.equal(fs.readFileSync(path.join(target, "generation"), "utf8"), "original");
    });

    it("rolls back a candidate whose load observer rejects after publication", async () => {
      const failure = new Error("observer failed after candidate load");
      let candidate;
      observer = lumine.packages.onDidLoadPackage((loaded) => {
        if (
          loaded.name !== name ||
          fs.readFileSync(path.join(target, "generation"), "utf8") !== "candidate"
        )
          return;
        candidate = loaded;
        assert.equal(lumine.packages.getLoadedPackage(name), candidate);
        throw failure;
      });

      await assert.rejects(
        packageManager.installGitHubPackage(pack),
        (
          (expected) => (error) =>
            isDeepStrictEqual(error, expected)
        )(failure),
      );

      assert.notEqual(candidate, undefined);
      const restored = lumine.packages.getActivePackage(name);
      assert.notEqual(restored, candidate);
      assert.equal(restored.mainModule.generation, "original");
    });

    it("retains the backup if a different generation takes over the candidate slot", async (testContext) => {
      const failure = new Error("candidate activation lost its ownership");
      const activate = packageManager.activateInstalledPackage.bind(packageManager);
      let intervening;
      testContext.mock.method(packageManager, "activateInstalledPackage", async (...args) => {
        const candidate = await activate(...args);
        await lumine.packages.unloadPackage(name, { serialize: false });
        intervening = await lumine.packages.activatePackage(name);
        assert.notEqual(intervening, candidate);
        throw failure;
      });

      let rejected;
      await packageManager.installGitHubPackage(pack).catch((error) => (rejected = error));

      assert.equal(rejected instanceof AggregateError, true);
      assert.equal(rejected.cause, failure);
      assert.equal(lumine.packages.getActivePackage(name), intervening);
      assert.equal(fs.readFileSync(path.join(target, "generation"), "utf8"), "candidate");
      const recovery = fs.readdirSync(root).find((entry) => entry.startsWith(".lumine-recovery-"));
      assert.notEqual(recovery, undefined);
      assert.equal(fs.readFileSync(path.join(root, recovery, "generation"), "utf8"), "original");
    });

    it("leaves a restart-required replacement on disk without loading a new generation", async (testContext) => {
      original.metadata.requiresRestartOnUpdate = true;
      const unload = testContext.mock.method(lumine.packages, "unloadPackage");
      const activate = testContext.mock.method(
        packageManager,
        "activateInstalledPackage",
        () => {},
      );

      await packageManager.installGitHubPackage(pack);

      assert.deepEqual(globalThis.callArgs(unload), [[name, { preserveModuleCache: true }]]);
      assert.equal(activate.mock.callCount(), 0);
      assert.ok(!lumine.packages.getLoadedPackage(name));
      assert.equal(fs.readFileSync(path.join(target, "generation"), "utf8"), "candidate");
    });
  });

  describe("::installGitHubPackage()", function () {
    function prepareLifecycleInstall(testContext) {
      const root = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), "settings-view-rollback-")),
      );
      const name = "rollback-package";
      const target = path.join(root, name);
      const metadata = {
        name,
        version: "1.0.0",
        repository: "owner/repo",
        engines: { lumine: "*" },
      };
      fs.mkdirSync(target);
      const originalManifest = JSON.stringify({ ...metadata, version: "0.9.0" });
      fs.writeFileSync(path.join(target, "package.json"), originalManifest);
      fs.writeFileSync(path.join(target, "old-marker"), "original files");
      const InstallationService = installation.InstallationService;
      testContext.mock.method(InstallationService.prototype, "fetchPackageFiles", async (stage) => {
        fs.writeFileSync(path.join(stage, "package.json"), JSON.stringify(metadata));
        return "a".repeat(40);
      });
      const getLuminePackagesDirectoryResult2 = root;
      testContext.mock.method(
        packageManager,
        "getLuminePackagesDirectory",
        () => getLuminePackagesDirectoryResult2,
      );
      testContext.mock.method(packageManager, "getGitCommand", () => "git");
      testContext.mock.method(packageManager, "getNpmCommand", () => "npm");
      const runProcessResult2 = Promise.resolve({ stdout: "" });
      testContext.mock.method(packageManager, "runProcess", () => runProcessResult2);
      const original = { name, path: target, metadata: {} };
      const fixture = {
        root,
        target,
        name,
        originalManifest,
        original,
        restored: { ...original },
        loaded: original,
        lifecycleState: "loaded",
        pack: {
          name,
          repository: "owner/repo",
          installSource: "owner/repo",
          resolvedSha: "a".repeat(40),
        },
      };
      testContext.mock.method(lumine.packages, "getLoadedPackage", () => fixture.loaded);
      const getAvailablePackageResult8 = { path: target };
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackage",
        () => getAvailablePackageResult8,
      );
      testContext.mock.method(
        lumine.packages,
        "loadPackage",
        () => (fixture.loaded = fixture.restored),
      );
      testContext.mock.method(
        lumine.packages,
        "getPackageLifecycleState",
        () => fixture.lifecycleState,
      );
      return fixture;
    }

    it("restores the original lifecycle when unload completes and beforeSwap rejects", async (testContext) => {
      const fixture = prepareLifecycleInstall(testContext);
      const failure = new Error("Unload observer failed after cleanup");
      testContext.mock.method(lumine.packages, "unloadPackage", async () => {
        fixture.loaded = null;
        fixture.lifecycleState = undefined;
        throw failure;
      });
      testContext.mock.method(
        lumine.packages,
        "restorePackageLifecycle",
        async (restored, lifecycleState) => {
          fixture.lifecycleState = lifecycleState;
          return restored;
        },
      );
      testContext.mock.method(packageManager, "activateInstalledPackage", () => {});

      try {
        await assert.rejects(
          packageManager.installGitHubPackage(fixture.pack),
          (
            (expected) => (error) =>
              isDeepStrictEqual(error, expected)
          )(failure),
        );

        assert.deepEqual(globalThis.callArgs(lumine.packages.unloadPackage), [
          [
            fixture.name,
            {
              preserveModuleCache: false,
            },
          ],
        ]);
        assert.deepEqual(globalThis.callArgs(lumine.packages.restorePackageLifecycle), [
          [fixture.restored, "loaded"],
        ]);
        assert.equal(fixture.loaded, fixture.restored);
        assert.equal(fixture.lifecycleState, "loaded");
        assert.equal(packageManager.activateInstalledPackage.mock.callCount(), 0);
        assert.equal(
          fs.readFileSync(path.join(fixture.target, "package.json"), "utf8"),
          fixture.originalManifest,
        );
        assert.equal(
          fs.readFileSync(path.join(fixture.target, "old-marker"), "utf8"),
          "original files",
        );
      } finally {
        removeFixture(fixture.root);
      }
    });

    for (const scenario of ["cleanup completed", "reconcile failed", "unload incomplete"]) {
      it(`preserves rollback failures and the original snapshot when ${scenario}`, async (testContext) => {
        const fixture = prepareLifecycleInstall(testContext);
        const activationFailure = new Error("Replacement activation failed");
        const unloadFailure = new Error("Rollback unload observer failed");
        const reconcileFailure = new Error("Original lifecycle could not be restored");
        let unloadCount = 0;
        testContext.mock.method(lumine.packages, "unloadPackage", async () => {
          unloadCount++;
          if (unloadCount === 1 || scenario !== "unload incomplete") {
            fixture.loaded = null;
            fixture.lifecycleState = undefined;
          }
          if (unloadCount === 2) throw unloadFailure;
        });
        testContext.mock.method(
          packageManager,
          "activateInstalledPackage",
          async (_name, _metadata, state) => {
            fixture.loaded = { name: fixture.name, path: fixture.target, metadata: {} };
            state.candidate = fixture.loaded;
            fixture.lifecycleState = "active";
            throw activationFailure;
          },
        );
        testContext.mock.method(
          lumine.packages,
          "restorePackageLifecycle",
          async (restored, lifecycleState) => {
            if (scenario === "reconcile failed") throw reconcileFailure;
            fixture.lifecycleState = lifecycleState;
            return restored;
          },
        );
        let failure;

        try {
          await packageManager
            .installGitHubPackage(fixture.pack)
            .catch((error) => (failure = error));

          assert.equal(failure instanceof AggregateError, true);
          assert.equal(failure.errors[0], activationFailure);
          assert.equal(failure.cause, activationFailure);
          assert.equal(lumine.packages.unloadPackage.mock.callCount(), 2);
          assert.deepEqual(lumine.packages.unloadPackage.mock.calls.at(-1).arguments, [
            fixture.name,
            { serialize: false },
          ]);
          if (scenario === "unload incomplete") {
            assert.equal(lumine.packages.restorePackageLifecycle.mock.callCount(), 0);
            assert.deepEqual(failure.errors, [activationFailure, unloadFailure]);
            const recovery = fs
              .readdirSync(fixture.root)
              .find((entry) => entry.startsWith(".lumine-recovery-"));
            assert.notEqual(recovery, undefined);
            assert.equal(
              fs.readFileSync(path.join(fixture.root, recovery, "package.json"), "utf8"),
              fixture.originalManifest,
            );
            assert.equal(fs.existsSync(path.join(fixture.target, "old-marker")), false);
          } else {
            assert.deepEqual(globalThis.callArgs(lumine.packages.restorePackageLifecycle), [
              [fixture.restored, "loaded"],
            ]);
            if (scenario === "reconcile failed") {
              assert.deepEqual(failure.errors, [
                activationFailure,
                unloadFailure,
                reconcileFailure,
              ]);
            } else {
              assert.deepEqual(failure.errors, [activationFailure, unloadFailure]);
              assert.equal(fixture.loaded, fixture.restored);
              assert.equal(fixture.lifecycleState, "loaded");
            }
            assert.equal(
              fs.readFileSync(path.join(fixture.target, "package.json"), "utf8"),
              fixture.originalManifest,
            );
            assert.equal(
              fs.readFileSync(path.join(fixture.target, "old-marker"), "utf8"),
              "original files",
            );
          }
        } finally {
          removeFixture(fixture.root);
        }
      });
    }

    it("reinstalls an installed package from its recorded source, not the bare name", async (testContext) => {
      const resolvePackageSourceResult = Promise.reject(new Error("stop"));
      testContext.mock.method(
        packageManager,
        "resolvePackageSource",
        () => resolvePackageSourceResult,
      );
      const pack = {
        name: "hydrogen-next",
        apmInstallSource: { type: "git", source: "lumine-code/hydrogen-next" },
      };

      let rejected = false;
      await packageManager.installGitHubPackage(pack).catch(() => (rejected = true));

      assert.equal(rejected, true);
      globalThis.assertCalledWith(packageManager.resolvePackageSource, "lumine-code/hydrogen-next");
    });

    it("preserves an explicit version selector from installSource", async (testContext) => {
      const resolvePackageSourceResult2 = Promise.reject(new Error("stop"));
      testContext.mock.method(
        packageManager,
        "resolvePackageSource",
        () => resolvePackageSourceResult2,
      );
      const pack = {
        name: "asiloisad/community-invert-colors@0.4.0",
        installSource: "asiloisad/community-invert-colors@0.4.0",
        repository: "asiloisad/community-invert-colors",
      };

      let rejected = false;
      await packageManager.installGitHubPackage(pack).catch(() => (rejected = true));

      assert.equal(rejected, true);
      // The pinned tag must survive; installing the bare repo would grab latest.
      globalThis.assertCalledWith(
        packageManager.resolvePackageSource,
        "asiloisad/community-invert-colors@0.4.0",
      );
    });

    it("installs from the repository when no installSource is present, not the bare name", async (testContext) => {
      const resolvePackageSourceResult3 = Promise.reject(new Error("stop"));
      testContext.mock.method(
        packageManager,
        "resolvePackageSource",
        () => resolvePackageSourceResult3,
      );
      // A catalog/registry pack that carries only name + repository (+ version).
      const pack = {
        name: "hydrogen-next",
        repository: "lumine-code/hydrogen-next",
        version: "4.14.1",
      };

      let rejected = false;
      await packageManager.installGitHubPackage(pack).catch(() => (rejected = true));

      assert.equal(rejected, true);
      // The pinned-version attempt must target the repository, never "hydrogen-next".
      const source = packageManager.resolvePackageSource.mock.calls.at(-1).arguments[0];
      assert.ok(source.includes("lumine-code/hydrogen-next"));
    });

    it("starts a newly installed package through the ordinary bootstrap", async function (testContext) {
      const pack = { name: "new-package", path: path.join(os.tmpdir(), "new-package") };
      const getAvailablePackageResult9 = pack;
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackage",
        () => getAvailablePackageResult9,
      );
      const loadPackageResult = pack;
      testContext.mock.method(lumine.packages, "loadPackage", () => loadPackageResult);
      testContext.mock.method(lumine.packages, "isPackageDisabled", () => false);
      const startPackageResult = Promise.resolve();
      testContext.mock.method(lumine.packages, "startPackage", () => startPackageResult);

      const result = packageManager.activateInstalledPackage(
        pack.name,
        {},
        { packagePath: pack.path },
      );

      globalThis.assertCalledWith(lumine.packages.loadPackage, "new-package");
      globalThis.assertCalledWith(lumine.packages.startPackage, "new-package");
      await assert.doesNotReject(result);
    });

    for (const [theme, lifecycleState] of [
      [false, "loaded"],
      ["ui", "active"],
    ]) {
      it(`restores a ${lifecycleState} replacement through the core lifecycle`, async (testContext) => {
        const pack = { name: "new-package", path: path.join(os.tmpdir(), "new-package") };
        const getAvailablePackageResult10 = pack;
        testContext.mock.method(
          lumine.packages,
          "getAvailablePackage",
          () => getAvailablePackageResult10,
        );
        const loadPackageResult2 = pack;
        testContext.mock.method(lumine.packages, "loadPackage", () => loadPackageResult2);
        const restorePackageLifecycleResult2 = pack;
        testContext.mock.method(
          lumine.packages,
          "restorePackageLifecycle",
          async () => restorePackageLifecycleResult2,
        );
        testContext.mock.method(lumine.packages, "startPackage", () => {});

        await packageManager.activateInstalledPackage(
          pack.name,
          { theme },
          {
            packagePath: pack.path,
            lifecycleState,
          },
        );

        assert.deepEqual(globalThis.callArgs(lumine.packages.restorePackageLifecycle), [
          [pack, lifecycleState],
        ]);
        assert.equal(lumine.packages.startPackage.mock.callCount(), 0);
      });
    }

    it("keeps an installed shadow copy from activating the winning package", async (testContext) => {
      const name = "new-package";
      const getAvailablePackageResult11 = {
        name,
        path: path.join(os.tmpdir(), "packages-dev", name),
      };
      testContext.mock.method(
        lumine.packages,
        "getAvailablePackage",
        () => getAvailablePackageResult11,
      );
      testContext.mock.method(lumine.packages, "loadPackage", () => {});
      testContext.mock.method(lumine.packages, "startPackage", () => {});

      await packageManager.activateInstalledPackage(
        name,
        {},
        {
          packagePath: path.join(os.tmpdir(), "packages", name),
        },
      );

      assert.equal(lumine.packages.loadPackage.mock.callCount(), 0);
      assert.equal(lumine.packages.startPackage.mock.callCount(), 0);
    });
  });

  describe("::packageHasSettings", function () {
    it("returns true when the package has config", function () {
      const pack = lumine.packages.loadPackage(
        path.join(__dirname, "../../spec/fixtures", "package-with-config"),
      );
      assert.equal(pack.mainModule, null);
      assert.equal(packageManager.packageHasSettings("package-with-config"), true);
      assert.equal(pack.mainModule, null);
    });

    it("returns false when the package does not have config and doesn't define language grammars", () =>
      assert.equal(packageManager.packageHasSettings("random-package"), false));

    it("returns true when the package does not have config, but does define language grammars", (testContext) => {
      const packageName = "language-test";
      const getGrammarsResult = [
        {
          name: "Test",
          scopeName: "source.test",
          type: "tree-sitter",
          packageName,
        },
      ];
      testContext.mock.method(lumine.grammars, "getGrammars", () => getGrammarsResult);

      assert.equal(packageManager.packageHasSettings(packageName), true);
    });

    it("does not expose settings for a package with only an unnamed injection grammar", (testContext) => {
      const packageName = "language-injection-test";
      const getGrammarsResult2 = [
        {
          scopeName: "text.injection-test",
          type: "tree-sitter",
          packageName,
          grammarFilePath: path.join(
            __dirname,
            "../../spec",
            "fixtures",
            packageName,
            "grammars",
            "tree-sitter-test.json",
          ),
        },
      ];
      testContext.mock.method(lumine.grammars, "getGrammars", () => getGrammarsResult2);

      assert.equal(packageManager.packageHasSettings(packageName), false);
    });
  });

  describe("::loadOutdated", function () {
    it("caches results", async (testContext) => {
      const getGitPackageUpdatesResult = Promise.resolve([{ name: "boop" }]);
      testContext.mock.method(
        packageManager,
        "getGitPackageUpdates",
        () => getGitPackageUpdatesResult,
      );

      await new Promise((resolve) => packageManager.loadOutdated(false, resolve));

      assert.deepEqual(packageManager.apmCache.loadOutdated.value, [{ name: "boop" }]);

      await new Promise((resolve) => packageManager.loadOutdated(false, resolve));

      assert.equal(packageManager.getGitPackageUpdates.mock.callCount(), 1);
    });

    it("expires results if it is called with clearCache set to true", async (testContext) => {
      packageManager.apmCache.loadOutdated = {
        value: ["hi"],
        expiry: Date.now() + 999999999,
      };
      const getGitPackageUpdatesResult2 = Promise.resolve([{ name: "boop" }]);
      testContext.mock.method(
        packageManager,
        "getGitPackageUpdates",
        () => getGitPackageUpdatesResult2,
      );

      await new Promise((resolve) => packageManager.loadOutdated(true, resolve));

      assert.equal(packageManager.getGitPackageUpdates.mock.callCount(), 1);
      assert.deepEqual(packageManager.apmCache.loadOutdated.value, [{ name: "boop" }]);
    });
  });

  describe("::getGitPackageUpdates()", function () {
    it("keeps the more recent check when Git responds out of order", async (t) => {
      const first = Promise.withResolvers();
      const current = "c".repeat(40);
      const pack = {
        name: "sample",
        repository: "owner/sample",
        apmInstallSource: { type: "git", source: "owner/sample", sha: "a".repeat(40) },
      };
      t.mock.method(packageManager, "getLocalPackages", () => ({ git: [pack] }));
      const run = t.mock.method(packageManager, "runProcess", async () => ({ stdout: current }));
      run.mock.mockImplementationOnce(() => first.promise);
      t.mock.method(packageManager, "inspectPackageUpdate", async () => ({ name: pack.name }));
      const older = packageManager.getGitPackageUpdates();
      const newer = await packageManager.getGitPackageUpdates();
      first.resolve({ stdout: "b".repeat(40) });
      assert.equal(newer[0].latestSha, current);
      assert.deepEqual(await older, newer);
      assert.deepEqual(packageManager.getAvailableUpdates(), newer);
    });
    it("finds a newer tag for packages installed with the default selector", async (testContext) => {
      const getLocalPackagesResult2 = {
        git: [
          {
            name: "sample",
            version: "1.0.0",
            apmInstallSource: {
              type: "git",
              source: "owner/sample",
              updatePolicy: "latest-tag",
              sha: "1111111111111111111111111111111111111111",
            },
          },
        ],
      };
      testContext.mock.method(packageManager, "getLocalPackages", () => getLocalPackagesResult2);
      const resolvePackageSourceResult4 = Promise.resolve({
        sha: "2222222222222222222222222222222222222222",
        version: "2.0.0",
        selector: { type: "latest", value: "v2.0.0" },
      });
      testContext.mock.method(
        packageManager,
        "resolvePackageSource",
        () => resolvePackageSourceResult4,
      );
      const inspectPackageUpdateResult = Promise.resolve({ name: "sample" });
      testContext.mock.method(
        packageManager,
        "inspectPackageUpdate",
        () => inspectPackageUpdateResult,
      );

      const updates = await packageManager.getGitPackageUpdates();
      assert.equal(updates.length, 1);
      assert.equal(updates[0].latestSha, "2222222222222222222222222222222222222222");
      assert.equal(updates[0].latestVersion, "2.0.0");
      assert.deepEqual(updates[0].resolvedRef, { type: "latest", value: "v2.0.0" });
      assert.deepEqual(packageManager.getAvailableUpdates(), updates);
    });

    it("does not offer an update when the new commit changes the package name", async (testContext) => {
      const getLocalPackagesResult3 = {
        git: [
          {
            name: "old-package-name",
            version: "1.0.0",
            apmInstallSource: {
              type: "git",
              source: "owner/sample",
              updatePolicy: "latest-tag",
              sha: "1111111111111111111111111111111111111111",
            },
          },
        ],
      };
      testContext.mock.method(packageManager, "getLocalPackages", () => getLocalPackagesResult3);
      const resolvePackageSourceResult5 = Promise.resolve({
        sha: "2222222222222222222222222222222222222222",
        version: "2.0.0",
        selector: { type: "latest", value: "v2.0.0" },
      });
      testContext.mock.method(
        packageManager,
        "resolvePackageSource",
        () => resolvePackageSourceResult5,
      );
      const inspectPackageUpdateResult2 = Promise.resolve({ name: "new-package-name" });
      testContext.mock.method(
        packageManager,
        "inspectPackageUpdate",
        () => inspectPackageUpdateResult2,
      );

      const updates = await packageManager.getGitPackageUpdates();
      assert.equal(updates.length, 1);
      assert.deepEqual(updates[0].renamedPackage, {
        from: "old-package-name",
        to: "new-package-name",
        sha: "2222222222222222222222222222222222222222",
      });
      assert.equal(updates[0].latestSha, undefined);
      assert.ok(updates[0].originWarning.includes("not an update"));
    });

    it("does not check explicitly pinned tags or commits", async (testContext) => {
      const getLocalPackagesResult4 = {
        git: [
          {
            name: "sample",
            apmInstallSource: {
              type: "git",
              source: "owner/sample#tag:v1.0.0",
              updatePolicy: "pinned",
              sha: "1111111111111111111111111111111111111111",
            },
          },
        ],
      };
      testContext.mock.method(packageManager, "getLocalPackages", () => getLocalPackagesResult4);
      testContext.mock.method(packageManager, "resolvePackageSource", () => {});

      const updates = await packageManager.getGitPackageUpdates();
      assert.deepEqual(updates, []);
      assert.equal(packageManager.resolvePackageSource.mock.callCount(), 0);
    });

    it("reports a moved pinned tag as suspicious without offering a new SHA", async (testContext) => {
      const getLocalPackagesResult5 = {
        git: [
          {
            name: "sample",
            apmInstallSource: {
              type: "git",
              source: "owner/sample#tag:v1.0.0",
              selector: { type: "tag", value: "v1.0.0" },
              updatePolicy: "pinned",
              sha: "1111111111111111111111111111111111111111",
            },
          },
        ],
      };
      testContext.mock.method(packageManager, "getLocalPackages", () => getLocalPackagesResult5);
      const resolvePackageSourceResult6 = Promise.resolve({
        sha: "2222222222222222222222222222222222222222",
      });
      testContext.mock.method(
        packageManager,
        "resolvePackageSource",
        () => resolvePackageSourceResult6,
      );

      const updates = await packageManager.getGitPackageUpdates();
      assert.equal(updates.length, 1);
      assert.equal(
        updates[0].suspiciousTagMove.remoteSha,
        "2222222222222222222222222222222222222222",
      );
      assert.equal(updates[0].latestSha, undefined);
    });
  });

  describe("catalog-discovered updates", function () {
    const installedPackage = (updatePolicy = "latest-tag") => ({
      name: "sample",
      version: "1.0.0",
      repository: "owner/sample",
      apmInstallSource: {
        type: "git",
        source: "owner/sample",
        origin: "github.com/owner/sample",
        updatePolicy,
        sha: "1".repeat(40),
      },
    });

    const catalogPackage = (version = "2.0.0") => ({
      name: "sample",
      version,
      repository: "owner/sample",
      originKey: "github.com/owner/sample",
      status: "ready",
      engines: { lumine: "*" },
      resolvedSha: "2".repeat(40),
      refs: {
        latestStable: { name: `v${version}`, version, sha: "2".repeat(40) },
      },
    });

    it("publishes a newer latest-tag snapshot without resolving or inspecting its ref", function (testContext) {
      const getLocalPackagesResult6 = {
        git: [installedPackage()],
      };
      testContext.mock.method(packageManager, "getLocalPackages", () => getLocalPackagesResult6);
      const resolve = testContext.mock.method(packageManager, "resolvePackageSource", () => {});
      const inspect = testContext.mock.method(packageManager, "inspectPackageUpdate", () => {});
      const changed = testContext.mock.fn();
      packageManager.onDidChangeAvailableUpdates(changed);

      const updates = packageManager.mergeCatalogUpdates([catalogPackage()]);

      assert.equal(resolve.mock.callCount(), 0);
      assert.equal(inspect.mock.callCount(), 0);
      assert.equal(updates.length, 1);
      assert.equal(updates[0].latestSha, "2".repeat(40));
      assert.equal(updates[0].latestVersion, "2.0.0");
      assert.deepEqual(updates[0].resolvedRef, { type: "latest", value: "v2.0.0" });
      globalThis.assertCalledWith(changed, updates);
    });

    it("ignores equal releases, branches, and snapshots not matching their manifest", function (testContext) {
      const branch = installedPackage("default-branch");
      const latest = installedPackage();
      const getLocalPackagesResult7 = { git: [branch, latest] };
      testContext.mock.method(packageManager, "getLocalPackages", () => getLocalPackagesResult7);
      const mismatched = catalogPackage("2.0.0");
      mismatched.resolvedSha = "3".repeat(40);

      assert.deepEqual(packageManager.mergeCatalogUpdates([mismatched]), []);

      const equal = catalogPackage("1.0.0");
      assert.deepEqual(packageManager.mergeCatalogUpdates([equal]), []);

      const older = catalogPackage("0.9.0");
      assert.deepEqual(packageManager.mergeCatalogUpdates([older]), []);
    });

    it("removes a prior catalog result when the next snapshot no longer offers it", function (testContext) {
      const getLocalPackagesResult8 = {
        git: [installedPackage()],
      };
      testContext.mock.method(packageManager, "getLocalPackages", () => getLocalPackagesResult8);
      packageManager.mergeCatalogUpdates([catalogPackage()]);
      assert.equal(packageManager.getAvailableUpdates().length, 1);

      packageManager.mergeCatalogUpdates([]);

      assert.deepEqual(packageManager.getAvailableUpdates(), []);
    });

    it("rejects renamed and engine-incompatible catalog manifests", function (testContext) {
      const getLocalPackagesResult9 = {
        git: [installedPackage()],
      };
      testContext.mock.method(packageManager, "getLocalPackages", () => getLocalPackagesResult9);
      const renamed = catalogPackage();
      renamed.name = "renamed-sample";
      assert.deepEqual(packageManager.mergeCatalogUpdates([renamed]), []);

      const incompatible = catalogPackage();
      incompatible.engines = { lumine: ">=999.0.0" };
      assert.deepEqual(packageManager.mergeCatalogUpdates([incompatible]), []);
    });

    it("lets a full direct check replace catalog-discovered state", async function (testContext) {
      testContext.mock.method(
        packageManager,
        "getLocalPackages",
        globalThis.mockResult.sequence([{ git: [installedPackage()] }, { git: [] }]),
      );
      packageManager.mergeCatalogUpdates([catalogPackage()]);
      assert.equal(packageManager.getAvailableUpdates().length, 1);

      const updates = await packageManager.getGitPackageUpdates();

      assert.deepEqual(updates, []);
      assert.deepEqual(packageManager.getAvailableUpdates(), []);
    });
  });
});
