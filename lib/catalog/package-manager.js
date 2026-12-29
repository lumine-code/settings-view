const { formatPackageName, BufferedProcess, CompositeDisposable, Emitter } = require("lumine");
const fs = require("node:fs");
const path = require("path");
const installation = require("./installation-tools");

const {
  inventoryLinkTarget,
  packageCoordinate,
  packageOrigin,
  packageOriginKey,
} = require("../utils");

async function inspectInventoryLink(pack, signal) {
  if (!pack.path) return;
  let target = null;
  try {
    const entry = await fs.promises.lstat(pack.path);
    if (!signal?.aborted && entry.isSymbolicLink()) target = await fs.promises.realpath(pack.path);
  } catch {
    // Missing or inaccessible entries have no link badge.
  }
  pack[inventoryLinkTarget] = target;
}

function isInstallSlot(pack, packagePath) {
  return pack?.path != null && path.relative(pack.path, packagePath) === "";
}

// Check the install slot itself, including a broken link. Following the link
// would both add a stat and lose entries whose targets have disappeared.
function hasPackageEntry(packagePath) {
  if (!packagePath) return false;
  try {
    const entry = fs.lstatSync(packagePath);
    return entry.isDirectory() || entry.isSymbolicLink();
  } catch {
    return false;
  }
}

// Whether a package tree carries a compiled native module. Once one of those is
// loaded, the process holds it until it exits, so the files underneath it can
// be replaced but the code cannot.
function containsNativeModule(packagePath) {
  const stack = [path.join(packagePath, "node_modules")];
  while (stack.length > 0) {
    const directory = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        stack.push(path.join(directory, entry.name));
      } else if (entry.name.endsWith(".node")) {
        return true;
      }
    }
  }
  return false;
}

module.exports = class PackageManager {
  constructor() {
    // Millisecond expiry for cached loadOutdated, etc. values
    this.CACHE_EXPIRY = 1000 * 60 * 10;
    this.packagePromises = [];
    this.apmCache = {
      loadOutdated: {
        value: null,
        expiry: 0,
      },
    };
    this.availableUpdates = new Map();
    this.gitCheckGeneration = 0;
    this.publishedGitCheck = 0;
    this.catalogUpdateOrigins = new Set();

    this.emitter = new Emitter();
  }

  getAvatarCache() {
    if (this.avatarCache != null) return this.avatarCache;
    const AvatarCache = require("./avatar-cache");
    return (this.avatarCache = new AvatarCache(this));
  }

  getCatalogClient() {
    if (this.catalogClient != null) return this.catalogClient;
    const PackageCatalogClient = require("./package-catalog-client");
    return (this.catalogClient = new PackageCatalogClient({ packageManager: this }));
  }

  isPackageInstalled(packageName) {
    return (
      lumine.packages.isPackageLoaded(packageName) ||
      lumine.packages.getAvailablePackage(packageName) != null
    );
  }

  packageHasSettings(packageName) {
    const grammars = lumine.grammars.getGrammars() ?? [];
    for (let grammar of grammars) {
      if (grammar.packageName === packageName && grammar.name && grammar.scopeName) return true;
    }

    const schema = lumine.config.getSchema(packageName);
    return schema != null && schema.type !== "any";
  }

  loadInstalled(callback) {
    try {
      return callback(null, this.getLocalPackages());
    } catch (error) {
      return callback(error);
    }
  }

  loadFeatured(loadThemes, callback) {
    if (!callback) {
      callback = loadThemes;
    }

    return callback(null, []);
  }

  loadOutdated(clearCache, callback) {
    if (clearCache) {
      this.clearOutdatedCache();
      // Short circuit if we have cached data.
    } else if (this.apmCache.loadOutdated.value && this.apmCache.loadOutdated.expiry > Date.now()) {
      return callback(null, this.getAvailableUpdates());
    }

    this.getGitPackageUpdates().then((updatablePackages) => {
      // getGitPackageUpdates() owns the live implementation and updates this
      // state itself. Keep this assignment here as well so tests and embedders
      // that replace it with their own checker still get the same contract.
      this.replaceAvailableUpdates(updatablePackages);
      this.apmCache.loadOutdated = {
        value: updatablePackages,
        expiry: Date.now() + this.CACHE_EXPIRY,
      };

      for (const pack of Array.from(updatablePackages)) {
        this.emitPackageEvent("update-available", pack);
      }

      return callback(null, updatablePackages);
    }, callback);
  }

  clearOutdatedCache() {
    return (this.apmCache.loadOutdated = {
      value: null,
      expiry: 0,
    });
  }

  getAvailableUpdates() {
    return Array.from(this.availableUpdates.values());
  }

  onDidChangeAvailableUpdates(callback) {
    return this.emitter.on("did-change-available-updates", callback);
  }

  updateStateFingerprint(pack) {
    return JSON.stringify({
      name: pack.name,
      originKey: packageOrigin(pack),
      version: pack.version,
      latestSha: pack.latestSha,
      latestVersion: pack.latestVersion,
      resolvedRef: pack.resolvedRef,
      suspiciousTagMove: pack.suspiciousTagMove,
      renamedPackage: pack.renamedPackage,
      originWarning: pack.originWarning,
    });
  }

  availableUpdateMapsEqual(left, right) {
    if (left.size !== right.size) return false;
    for (const [originKey, update] of left) {
      const other = right.get(originKey);
      if (!other || this.updateStateFingerprint(update) !== this.updateStateFingerprint(other)) {
        return false;
      }
    }
    return true;
  }

  setAvailableUpdateMap(updates) {
    if (this.availableUpdateMapsEqual(this.availableUpdates, updates)) {
      this.availableUpdates = updates;
      return false;
    }
    this.availableUpdates = updates;
    this.emitter.emit("did-change-available-updates", this.getAvailableUpdates());
    return true;
  }

  replaceAvailableUpdates(packs) {
    const updates = new Map();
    for (const pack of packs || []) {
      const originKey = packageOrigin(pack);
      if (originKey && !updates.has(originKey)) updates.set(originKey, pack);
    }
    this.catalogUpdateOrigins.clear();
    this.setAvailableUpdateMap(updates);
    return this.getAvailableUpdates();
  }

  removeAvailableUpdate(pack) {
    const originKey = packageOrigin(pack);
    if (!originKey || !this.availableUpdates.has(originKey)) return false;
    const updates = new Map(this.availableUpdates);
    updates.delete(originKey);
    this.catalogUpdateOrigins.delete(originKey);
    return this.setAvailableUpdateMap(updates);
  }

  // Accept the already-validated, flattened records returned by the catalog
  // client. A catalog snapshot is authoritative for the exact release commit
  // it advertises: do not re-resolve its tag or fetch its manifest here. Other
  // update policies remain the responsibility of the live checker below.
  mergeCatalogUpdates(catalogPackages) {
    const catalogByOrigin = new Map();
    for (const pack of catalogPackages || []) {
      const originKey = packageOrigin(pack);
      if (originKey && !catalogByOrigin.has(originKey)) catalogByOrigin.set(originKey, pack);
    }

    const catalogUpdates = new Map();
    const gitPackages = this.getLocalPackages().git.filter((pack) => !pack.isShadowed);
    for (const installed of gitPackages) {
      const install = installed.apmInstallSource;
      if (!install || install.updatePolicy !== "latest-tag") continue;

      const originKey = packageOrigin(installed);
      const available = originKey && catalogByOrigin.get(originKey);
      const latest = available && available.refs && available.refs.latestStable;
      if (!this.isUsableCatalogUpdate(installed, available, latest)) continue;

      catalogUpdates.set(originKey, {
        ...installed,
        latestSha: latest.sha,
        latestVersion: latest.version,
        resolvedRef: { type: "latest", value: latest.name },
      });
    }

    const updates = new Map(this.availableUpdates);
    for (const originKey of this.catalogUpdateOrigins) updates.delete(originKey);
    this.catalogUpdateOrigins = new Set(catalogUpdates.keys());
    for (const [originKey, pack] of catalogUpdates) updates.set(originKey, pack);
    this.setAvailableUpdateMap(updates);
    return this.getAvailableUpdates();
  }

  isUsableCatalogUpdate(installed, available, latest) {
    if (!available || available.status !== "ready" || !latest) return false;
    if (available.name !== installed.name) return false;
    if (typeof latest.name !== "string" || !latest.name) return false;
    if (!/^[0-9a-f]{40}$/i.test(latest.sha || "")) return false;
    if ((available.resolvedSha || "").toLowerCase() !== latest.sha.toLowerCase()) return false;
    const installedSha = installed.apmInstallSource && installed.apmInstallSource.sha;
    if ((installedSha || "").toLowerCase() === latest.sha.toLowerCase()) return false;

    const semver = require("./semver");
    const installedVersion = semver.valid(installed.version);
    const latestVersion = semver.valid(latest.version);
    const manifestVersion = semver.valid(available.version);
    if (!installedVersion || !latestVersion || !manifestVersion) return false;
    if (semver.prerelease(latestVersion) || !semver.eq(manifestVersion, latestVersion)) {
      return false;
    }
    if (!semver.gt(latestVersion, installedVersion)) return false;

    const lumineVersion = this.normalizeVersion(lumine.application.getVersion());
    return this.satisfiesVersion(lumineVersion, available);
  }

  loadPackage(packageName, callback) {
    // Answer for the copy that owns the name, the one whose settings, commands,
    // and version the rest of the UI is talking about.
    const candidates = this.getAllLocalPackages().filter((pack) => pack.name === packageName);
    const pack = candidates.find((candidate) => !candidate.isShadowed) || candidates[0];
    if (pack) {
      return callback(null, pack);
    } else {
      return callback(new Error(`Package '${packageName}' is not installed.`));
    }
  }

  loadCompatiblePackageVersion(packageName, callback) {
    return this.loadPackage(packageName, (error, pack) => callback(null, error ? {} : pack));
  }

  getInstalled(options) {
    // Enumerate off the render path in chunks so opening the Packages/Themes
    // panels stays smooth even with a large install set. The Packages section
    // can also request current link badges during the same asynchronous pass.
    return this.loadInstalledPackages(options);
  }

  getFeatured(loadThemes) {
    return new Promise((resolve, reject) => {
      return this.loadFeatured(!!loadThemes, function (error, result) {
        if (error) {
          return reject(error);
        } else {
          return resolve(result);
        }
      });
    });
  }

  getOutdated(clearCache) {
    if (clearCache == null) {
      clearCache = false;
    }
    return new Promise((resolve, reject) => {
      this.loadOutdated(clearCache, function (error, result) {
        if (error) {
          reject(error);
        } else {
          resolve(result);
        }
      });
    });
  }

  getPackage(packageName) {
    return this.packagePromises[packageName] != null
      ? this.packagePromises[packageName]
      : (this.packagePromises[packageName] = new Promise((resolve, reject) => {
          this.loadPackage(packageName, function (error, result) {
            if (error) {
              return reject(error);
            } else {
              return resolve(result);
            }
          });
        }));
  }

  satisfiesVersion(version, metadata) {
    // A manifest that declares no engines.lumine range is incompatible: the
    // key is what marks a Lumine package, and install validation rejects a
    // manifest without it, so the card must not offer an install that would
    // only fail there.
    const semver = require("./semver");
    const engine = metadata.engines != null ? metadata.engines.lumine : undefined;
    if (typeof engine !== "string" || !semver.validRange(engine)) {
      return false;
    }
    return semver.satisfies(version, engine);
  }

  normalizeVersion(version) {
    if (typeof version === "string") {
      [version] = Array.from(version.split("-"));
    }
    return version;
  }

  update(pack, newVersion, callback) {
    const { name, theme, apmInstallSource } = pack;

    const errorMessage = newVersion
      ? `Updating to \u201C${name}@${newVersion}\u201D failed.`
      : "Updating to latest sha failed.";
    const onError = (error) => {
      error.packageInstallError = !theme;
      this.emitPackageEvent("update-failed", pack, error);
      return typeof callback === "function" ? callback(error) : undefined;
    };

    if ((apmInstallSource != null ? apmInstallSource.type : undefined) !== "git") {
      const error = new Error("Only Git repository package updates are supported.");
      error.packageInstallError = !theme;
      return onError(error);
    }

    this.emitPackageEvent("updating", pack);
    const exactUpdate = {
      ...pack,
      name: apmInstallSource.source,
      resolvedSha: pack.latestSha || pack.resolvedSha,
      selectedRef: pack.resolvedRef || pack.selectedRef || apmInstallSource.selector,
      updatePolicy: pack.updatePolicy || apmInstallSource.updatePolicy,
    };
    this.installGitHubPackage(exactUpdate).then(
      (updatedPack) => {
        this.clearOutdatedCache();
        this.removeAvailableUpdate(updatedPack);
        if (typeof callback === "function") {
          callback();
        }
        return this.emitPackageEvent("updated", updatedPack);
      },
      (error) => {
        error.message = error.message || errorMessage;
        return onError(error);
      },
    );
  }

  requiresRestartForReplacement(pack, target) {
    return containsNativeModule(target) || pack?.metadata?.requiresRestartOnUpdate === true;
  }

  shouldWaitForRestart(metadata, state = {}) {
    return state.requiresRestart === true || metadata?.requiresRestartOnUpdate === true;
  }

  notifyRestartRequired(name) {
    const notification = lumine.notifications.addSuccess(
      `Restart Lumine to load the new copy of \`${name}\`.`,
      {
        persistent: true,
        buttons: [
          {
            text: "Restart now",
            onDidClick() {
              return lumine.application.restart();
            },
          },
          {
            text: "I'll do it later",
            onDidClick() {
              notification.dismiss();
            },
          },
        ],
      },
    );
  }

  install(pack, callback, options = {}) {
    const { name, version, theme } = pack;
    const nameWithVersion = version != null ? `${name}@${version}` : name;

    const errorMessage = `Installing \u201C${nameWithVersion}\u201D failed.`;
    const onError = (error) => {
      error.packageInstallError = !theme;
      this.emitPackageEvent("install-failed", pack, error);
      return typeof callback === "function" ? callback(error) : undefined;
    };

    this.emitPackageEvent("installing", pack);
    this.installGitHubPackage(pack, options).then(
      (installedPack) => {
        pack = { ...pack, ...installedPack };
        this.clearOutdatedCache();
        this.removeAvailableUpdate(pack);
        // Loading and activation happen exactly once, in installGitHubPackage's
        // afterSwap hook (see activateInstalledPackage). Doing them again here
        // would run the package's activate() a second time \u2014 the source of a
        // freshly-installed package appearing to run twice.
        if (typeof callback === "function") {
          callback();
        }
        return this.emitPackageEvent("installed", pack);
      },
      (error) => {
        error.message = error.message || errorMessage;
        return onError(error);
      },
    );
  }

  replace(pack, callback) {
    return this.install(pack, callback, { allowReplace: true });
  }

  async uninstall(pack, callback) {
    const { name } = pack;
    let packagePath = null;
    let previousLifecycleState = null;
    let original = null;

    const errorMessage = `Uninstalling \u201C${name}\u201D failed.`;
    const onError = (error) => {
      this.emitPackageEvent("uninstall-failed", pack, error);
      return typeof callback === "function" ? callback(error) : undefined;
    };

    try {
      this.emitPackageEvent("uninstalling", pack);
      // The directory this card stands for, never a directory derived from the
      // package's name: a name can be provided by more than one directory, and
      // uninstalling one of them must not touch the others. The path is used
      // as recorded — resolving it would canonicalize a symlink and delete a
      // linked package's source instead of the link.
      packagePath = this.installedPackagePath(pack);
      if (!packagePath) {
        throw new Error(`Could not find where “${name}” is installed.`);
      }

      // Only the copy that actually loaded owns the loaded package for this
      // name; a shadowed copy is removed from disk and nothing else.
      const loadedPackage = lumine.packages.getLoadedPackage(name);
      const removingLoadedPackage = isInstallSlot(loadedPackage, packagePath);
      previousLifecycleState = removingLoadedPackage
        ? lumine.packages.getPackageLifecycleState(name)
        : null;
      const requiresRestart =
        removingLoadedPackage && this.requiresRestartForReplacement(loadedPackage, packagePath);
      if (removingLoadedPackage) {
        original = loadedPackage;
        await lumine.packages.unloadPackage(name, {
          preserveModuleCache: requiresRestart,
        });
      }

      if (hasPackageEntry(packagePath)) {
        await this.removePackageDir(packagePath);
      }
      this.clearOutdatedCache();
      this.removeAvailableUpdate(pack);
      lumine.packages.refreshPackageIndex(packagePath);

      // Another directory may still provide this name — a bundled package that
      // was overridden, a dev checkout, a second copy. Its disabled preference
      // belongs to the name, so it survives as long as any copy does.
      const remainingCopy = lumine.packages.getAvailablePackage(name);
      if (remainingCopy == null) {
        this.removePackageNameFromDisabledPackages(name);
      }

      if (removingLoadedPackage && remainingCopy != null && !requiresRestart) {
        await lumine.packages.reconcilePackage(name, {
          lifecycleState: previousLifecycleState,
          packagePath,
        });
      } else if (remainingCopy != null && requiresRestart) {
        this.notifyRestartRequired(name);
      }

      if (typeof callback === "function") callback();
      return this.emitPackageEvent("uninstalled", pack);
    } catch (error) {
      let reportedError = error;
      if (original && hasPackageEntry(packagePath)) {
        try {
          await this.restoreOriginalPackage(name, {
            original,
            lifecycleState: previousLifecycleState,
            packagePath,
          });
        } catch (restoreError) {
          reportedError = new AggregateError(
            [error, restoreError],
            `Uninstalling “${name}” failed and its previous lifecycle could not be restored.`,
            { cause: error },
          );
        }
      }
      reportedError.message = reportedError.message || errorMessage;
      return onError(reportedError);
    }
  }

  canUpgrade(installedPackage, availableVersion) {
    if (installedPackage == null) {
      return false;
    }

    const semver = require("./semver");
    const installedVersion = installedPackage.metadata.version;
    if (!semver.valid(installedVersion)) {
      return false;
    }
    if (!semver.valid(availableVersion)) {
      return false;
    }

    return semver.gt(availableVersion, installedVersion);
  }

  getPackageTitle({ name }) {
    return formatPackageName(name);
  }

  getRepositoryUrl({ metadata }) {
    let left;
    const { repository } = metadata;
    let repoUrl =
      (left =
        (repository != null ? repository.url : undefined) != null
          ? repository != null
            ? repository.url
            : undefined
          : repository) != null
        ? left
        : "";
    if (repoUrl.match("git@github")) {
      const repoName = repoUrl.split(":")[1];
      repoUrl = `https://github.com/${repoName}`;
    }
    const url = repoUrl
      .replace(/\.git$/, "")
      .replace(/\/+$/, "")
      .replace(/^git\+/, "");
    // A bare owner/repo shorthand must become a full GitHub URL, otherwise
    // opening it externally is treated as a file path (opens Explorer).
    return /^[\w.-]+\/[\w.-]+$/.test(url) ? `https://github.com/${url}` : url;
  }

  getRepositoryBugUri({ metadata }) {
    let bugUri;
    const { bugs } = metadata;
    if (typeof bugs === "string") {
      bugUri = bugs;
    } else {
      let left;
      bugUri =
        (left =
          (bugs != null ? bugs.url : undefined) != null
            ? bugs != null
              ? bugs.url
              : undefined
            : bugs != null
              ? bugs.email
              : undefined) != null
          ? left
          : this.getRepositoryUrl({ metadata }) + "/issues/new";
      if (bugUri.includes("@")) {
        bugUri = "mailto:" + bugUri;
      }
    }
    return bugUri;
  }

  checkNativeBuildTools() {
    return Promise.all([
      this.runProcess(this.getGitCommand(), ["--version"]),
      this.runProcess(this.getNpmCommand(), ["--version"]),
    ]);
  }

  getLuminePackagesDirectory() {
    return path.join(process.env.LUMINE_HOME, "packages");
  }

  // The directory a package occupies. A list entry knows its own directory —
  // one entry is one directory — while a catalog card knows only a name, which
  // resolves to whichever copy owns it.
  installedPackagePath(pack) {
    if (pack && pack.path) return pack.path;
    const name = pack && pack.name;
    if (!name) return null;
    const loadedPackage = lumine.packages.getLoadedPackage(name);
    if (loadedPackage) return loadedPackage.path;
    return lumine.packages.resolvePackagePath(name);
  }

  getGitCommand() {
    return "git";
  }

  getNpmCommand() {
    return process.platform === "win32" ? "npm.cmd" : "npm";
  }

  async runCatalogGit(args, { cwd, timeoutMs = 30_000, signal } = {}) {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 0x7fff_ffff) {
      throw new RangeError("Catalog Git requires a positive timeout in milliseconds.");
    }
    const command = this.getGitCommand();
    const controller = new AbortController();
    const abort = () =>
      controller.abort(new DOMException(`${command} was cancelled.`, "AbortError"));
    if (signal?.aborted) abort();
    controller.signal.throwIfAborted();

    signal?.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(() => {
      controller.abort(new Error(`${command} timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
    try {
      const { createGitExec } = installation.git;
      // These commands read remote data or use a disposable checkout. A forced
      // group termination lets the executor settle before that checkout is removed.
      const { exitCode, stdout, stderr } = await createGitExec(command)(args, cwd, {
        signal: controller.signal,
        killSignal: "SIGKILL",
      });
      controller.signal.throwIfAborted();
      if (exitCode !== 0) {
        const error = new Error(stderr || stdout || `${command} failed with exit code ${exitCode}`);
        error.stdout = stdout;
        error.stderr = stderr;
        throw error;
      }
      return { code: exitCode, stdout, stderr };
    } catch (error) {
      controller.signal.throwIfAborted();
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    }
  }

  runProcess(command, args, { timeoutMs, signal, ...processOptions } = {}) {
    return new Promise((resolve, reject) => {
      const abortError = () => new DOMException(`${command} was cancelled.`, "AbortError");
      if (signal?.aborted) return reject(abortError());

      let stdout = "";
      let stderr = "";
      let settled = false;
      let timeout = null;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
        callback(value);
      };
      const stop = (error) => {
        if (settled) return;
        error.stdout = stdout;
        error.stderr = stderr;
        finish(reject, error);
        try {
          process.kill();
        } catch {
          // The process may already have exited.
        }
      };
      const abort = () => stop(abortError());
      const process = new BufferedProcess({
        command,
        args,
        options: processOptions,
        stdout(output) {
          stdout += output;
        },
        stderr(output) {
          stderr += output;
        },
        exit(code) {
          if (code === 0) {
            finish(resolve, { code, stdout, stderr });
          } else {
            const error = new Error(stderr || stdout || `${command} failed with exit code ${code}`);
            error.stdout = stdout;
            error.stderr = stderr;
            finish(reject, error);
          }
        },
      });

      process.onWillThrowError(({ error, handle }) => {
        handle();
        error.stdout = stdout;
        error.stderr = stderr || error.message;
        finish(reject, error);
      });
      if (settled) return;
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort, { once: true });
      if (timeoutMs) {
        timeout = setTimeout(() => {
          stop(new Error(`${command} timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
      }
    });
  }

  getCloneUrl(source) {
    const { cloneUrlForRepository, parsePackageSource } = installation.source;
    return cloneUrlForRepository(parsePackageSource(source).repository);
  }

  resolvePackageSource(source) {
    const { resolvePackageSource } = installation.source;
    return resolvePackageSource(source, async (cloneUrl, options, patterns) => {
      const { stdout } = await this.runProcess(this.getGitCommand(), [
        "ls-remote",
        ...options,
        cloneUrl,
        ...patterns,
      ]);
      return stdout;
    });
  }

  // Removes a directory tree robustly and asynchronously. Async matters: a
  // synchronous remove of a deep node_modules tree blocks the renderer thread
  // and freezes the editor. Node's rm also retries on Windows' transient
  // ENOTEMPTY/EBUSY/EPERM (antivirus/indexer locks) and force-removes read-only
  // entries such as those under .git.
  // Removing a linked package removes the link, never the working copy it
  // points at — see PackageInstallationService.removePath.
  removePackageDir(dirPath) {
    return installation.InstallationService.removePath(dirPath);
  }

  async installGitHubPackage(pack, options = {}) {
    const InstallationService = installation.InstallationService;
    const service = new InstallationService({
      packagesDirectory: this.getLuminePackagesDirectory(),
      gitCommand: this.getGitCommand(),
      npmCommand: this.getNpmCommand(),
      run: this.runProcess.bind(this),
      capture: this.runProcess.bind(this),
      resolveSource: this.resolvePackageSource.bind(this),
      lumineVersion: this.normalizeVersion(lumine.application.getVersion()),
      beforeSwap: async (name, target, state) => {
        state.packagePath = target;
        const packages = lumine.packages;
        const original = packages.getLoadedPackage(name);
        // Only the copy being replaced is unloaded. When the install lands in
        // a different directory than the one that loaded — a second copy of
        // the name — the running package is left alone.
        if (!isInstallSlot(original, target)) return;
        state.original = original;
        state.lifecycleState = packages.getPackageLifecycleState(name);
        state.requiresRestart = this.requiresRestartForReplacement(original, target);
        await packages.unloadPackage(name, { preserveModuleCache: state.requiresRestart });
        if (isInstallSlot(packages.getLoadedPackage(name), target)) {
          throw new Error(`Package '${name}' still has a loaded generation in '${target}'.`);
        }
      },
      afterSwap: async (name, metadata, state, packagePath) => {
        // Native bindings and explicitly declared persistent custom-element
        // constructors cannot be replaced safely in a live renderer. Leave
        // the swapped package for the restart the card already asks for.
        if (this.shouldWaitForRestart(metadata, state)) {
          lumine.packages.refreshPackageIndex(packagePath);
          if (!state.original) this.notifyRestartRequired(name);
          return;
        }
        await this.activateInstalledPackage(name, metadata, state);
      },
      beforeRollback: async (name, { candidate }, packagePath) => {
        const packages = lumine.packages;
        let unloadError;
        if (
          isInstallSlot(candidate, packagePath) &&
          packages.getLoadedPackage(name) === candidate
        ) {
          try {
            // The original already saved its session state before the swap.
            await packages.unloadPackage(name, { serialize: false });
          } catch (error) {
            unloadError = error;
          }
        }
        if (isInstallSlot(packages.getLoadedPackage(name), packagePath)) {
          // Keep the installed files and the backup until this slot is free.
          throw (
            unloadError ??
            new Error(`Package '${name}' still has a loaded generation in '${packagePath}'.`)
          );
        }
        if (unloadError) return { errors: [unloadError] };
      },
      afterRollback: (name, state) => this.restoreOriginalPackage(name, state),
    });
    const installed = await service.install(pack, options);
    return {
      ...pack,
      ...installed.metadata,
      name: installed.packageName,
      installPath: installed.target,
      gitUrlInfo: pack.gitUrlInfo,
      apmInstallSource: installed.metadata.apmInstallSource,
    };
  }

  async restoreOriginalPackage(name, { original, lifecycleState, packagePath }) {
    const packages = lumine.packages;
    packages.refreshPackageIndex(packagePath);
    if (!original || packages.getLoadedPackage(name)) return;
    if (!isInstallSlot(packages.getAvailablePackage(name), packagePath)) return;
    const restored = packages.loadPackage(name);
    if (!isInstallSlot(restored, packagePath)) {
      throw new Error(`Could not load the restored package '${name}' from '${packagePath}'.`);
    }
    await packages.restorePackageLifecycle(restored, lifecycleState);
  }

  async activateInstalledPackage(name, metadata, state) {
    const packages = lumine.packages;
    const { packagePath, lifecycleState } = state;
    packages.refreshPackageIndex(packagePath);
    if (!isInstallSlot(packages.getAvailablePackage(name), packagePath)) return;
    const current = packages.getLoadedPackage(name);
    if (isInstallSlot(current, packagePath)) {
      throw new Error(`Package '${name}' still has a loaded generation in '${packagePath}'.`);
    }
    if (current) return;

    let pack;
    try {
      pack = packages.loadPackage(name);
    } finally {
      // Loading publishes synchronously. An observer can reject after that
      // publication, so retain the exact generation before awaiting activation.
      const candidate = packages.getLoadedPackage(name);
      if (isInstallSlot(candidate, packagePath)) state.candidate = candidate;
    }
    if (!isInstallSlot(pack, packagePath)) {
      throw new Error(`Could not load the installed package '${name}' from '${packagePath}'.`);
    }
    if (lifecycleState != null) return packages.restorePackageLifecycle(pack, lifecycleState);
    if (packages.isPackageDisabled(name)) return pack;
    // Installing a theme makes it available but does not silently change the
    // configured appearance. All other brand-new packages follow start policy.
    if (metadata.theme) return pack;
    return packages.startPackage(name);
  }

  getDevPackagesPath() {
    const configDirPath = lumine.getConfigDirPath
      ? lumine.getConfigDirPath()
      : process.env.LUMINE_HOME;
    return path.join(configDirPath, "packages-dev");
  }

  // Buckets a single available package into dev/user/core/git on `packages`.
  // Shared by the synchronous getLocalPackages() and the chunked async
  // loadInstalledPackages() so both classify identically.
  //
  // One directory produces one entry. Several directories may provide the same
  // package name; only the first of them loads, and the rest are listed as
  // shadowed so the user can see what is on disk and act on it.
  classifyLocalPackage(packages, availablePackage, metadata) {
    metadata = metadata || availablePackage.metadata || {};
    const packageInfo = {
      ...metadata,
      name: availablePackage.name,
      path: availablePackage.path,
      directoryName: availablePackage.dirname || path.basename(availablePackage.path || ""),
      tier: availablePackage.tier,
      nameSource: availablePackage.nameSource,
      // False for a bundled package while the editor runs from a source
      // checkout: it ships with Lumine, but the files being loaded are the
      // ones in the checkout.
      isBundled: availablePackage.isBundled,
      isShadowed: availablePackage.isWinner === false,
      shadowedBy: availablePackage.shadowedBy,
    };
    if (metadata.apmInstallSource && metadata.apmInstallSource.type === "git") {
      const installedOrigin = packageOriginKey(metadata.apmInstallSource.origin);
      const manifestOrigin = packageOriginKey(metadata.repository);
      if (!installedOrigin || !manifestOrigin || installedOrigin !== manifestOrigin) {
        packageInfo.originWarning =
          "This legacy installation has a missing or mismatched repository origin. It remains active, but its next update must pass strict origin validation.";
      }
    }

    // The tier a package's directory sits in decides where it is listed, and it
    // is what the loader ranks names by, so the two never disagree. A package
    // delivered through node_modules reports the bundled tier as well.
    const tier = availablePackage.tier;
    if (tier === "bundled") {
      packageInfo.packageKind = "builtin";
      packages.core.push(packageInfo);
    } else if (tier === "dev") {
      packages.dev.push(packageInfo);
    } else if (packageInfo.apmInstallSource && packageInfo.apmInstallSource.type === "git") {
      packages.git.push(packageInfo);
    } else {
      packages.user.push(packageInfo);
    }
    return packageInfo;
  }

  getLocalPackages() {
    const packages = { dev: [], user: [], core: [], git: [] };

    for (const pack of lumine.packages.getAvailablePackages({ includeShadowed: true })) {
      this.classifyLocalPackage(packages, pack, pack.metadata);
    }

    return packages;
  }

  // Share the core discovery rules, with asynchronous directory enumeration
  // and a bounded classification pass for the installed-package panel.
  async loadInstalledPackages({ inspectPackageLinks = false, signal } = {}) {
    signal?.throwIfAborted();
    const packages = { dev: [], user: [], core: [], git: [] };
    const { copies: available } = await lumine.packages.loadAvailablePackageIndex();
    signal?.throwIfAborted();
    const BATCH_SIZE = 20;

    const pending = [];
    for (let i = 0; i < available.length; i++) {
      const pack = available[i];
      const info = this.classifyLocalPackage(packages, pack, pack.metadata);
      // Resolve badge targets during the same bounded inventory pass. Themes
      // use the package index too and need no probes for unrelated packages.
      if (inspectPackageLinks && !info.theme && !(Array.isArray(info.themes) && info.themes.length))
        pending.push(inspectInventoryLink(info, signal));
      if ((i + 1) % BATCH_SIZE === 0 && i + 1 < available.length) {
        pending.push(new Promise((resolve) => setTimeout(resolve)));
        await Promise.all(pending);
        signal?.throwIfAborted();
        pending.length = 0;
      }
    }
    if (pending.length) await Promise.all(pending);
    signal?.throwIfAborted();

    return packages;
  }

  getAllLocalPackages() {
    const packages = this.getLocalPackages();
    return [].concat(packages.dev, packages.user, packages.core, packages.git);
  }

  findInstalledPackageByOrigin(originKey) {
    const normalizedOrigin = packageOriginKey(originKey);
    if (!normalizedOrigin) return null;

    const inventory = lumine.packages.getAvailablePackageIndex();
    if (this.installOrigins?.inventory !== inventory) {
      const packages = this.getLocalPackages();
      const byOrigin = new Map();
      for (const pack of [...packages.dev, ...packages.user, ...packages.git]) {
        const origin = packageOrigin(pack);
        if (!origin) continue;
        const previous = byOrigin.get(origin);
        if (!previous || (previous.isShadowed && !pack.isShadowed)) byOrigin.set(origin, pack);
      }
      this.installOrigins = { inventory, byOrigin };
    }
    return this.installOrigins.byOrigin.get(normalizedOrigin) ?? null;
  }

  inspectPackageUpdate(pack, resolvedSha, selectedRef) {
    return this.getCatalogClient().inspectResolvedManifest(pack, resolvedSha, selectedRef);
  }

  async getGitPackageUpdates() {
    const generation = ++this.gitCheckGeneration;
    const updates = [];
    // Only the copy that owns a name can be updated in place: an update swaps
    // the directory the package loads from, and a shadowed copy loads from
    // nowhere. Checking one anyway would poll a remote for a package the user
    // is not running.
    const gitPackages = this.getLocalPackages().git.filter((pack) => !pack.isShadowed);

    for (const pack of gitPackages) {
      const source = pack.apmInstallSource && pack.apmInstallSource.source;
      const currentSha = pack.apmInstallSource && pack.apmInstallSource.sha;
      if (!source || !currentSha) {
        continue;
      }

      if (pack.apmInstallSource.updatePolicy === "pinned") {
        const selector = pack.apmInstallSource.selector;
        if (selector && selector.type === "tag") {
          try {
            const resolvedTag = await this.resolvePackageSource(source);
            if (resolvedTag.sha && resolvedTag.sha !== currentSha) {
              updates.push({
                ...pack,
                suspiciousTagMove: { installedSha: currentSha, remoteSha: resolvedTag.sha },
                originWarning: `Tag "${selector.value}" moved to a different commit. The installed commit remains pinned.`,
              });
            }
          } catch {
            // A failed audit of one pinned tag must not stop other receipts.
          }
        }
        continue;
      }

      try {
        const policy = pack.apmInstallSource.updatePolicy;
        // Default-branch and legacy receipts follow remote HEAD without ever
        // switching to a newly created release tag.
        const resolved =
          policy && policy !== "default-branch" ? await this.resolvePackageSource(source) : null;
        let latestSha;
        let latestVersion;
        if (resolved) {
          latestSha = resolved.sha;
          latestVersion = resolved.version;
        } else {
          const cloneUrl = this.getCloneUrl(source);
          const { stdout } = await this.runProcess(this.getGitCommand(), [
            "ls-remote",
            cloneUrl,
            "HEAD",
          ]);
          latestSha = stdout.trim().split(/\s+/)[0];
        }
        if (latestSha && latestSha !== currentSha) {
          const resolvedRef = resolved ? resolved.selector : pack.apmInstallSource.selector;
          const updateMetadata = await this.inspectPackageUpdate(pack, latestSha, resolvedRef);
          if (updateMetadata.name !== pack.name) {
            updates.push({
              ...pack,
              renamedPackage: {
                from: pack.name,
                to: updateMetadata.name,
                sha: latestSha,
              },
              originWarning:
                `Repository update changes the package name from "${pack.name}" to ` +
                `"${updateMetadata.name}". This is not an update: uninstall ` +
                `"${pack.name}" before installing "${updateMetadata.name}".`,
            });
            continue;
          }
          updates.push({ ...pack, latestSha, latestVersion, resolvedRef });
        }
      } catch {
        // A single unreachable repository must not prevent other update checks.
      }
    }

    // The Settings tab may have closed and reopened while Git was running.
    // A slower, older check must not replace a more recent published snapshot.
    if (generation < this.publishedGitCheck) return this.getAvailableUpdates();
    this.publishedGitCheck = generation;
    this.replaceAvailableUpdates(updates);
    return updates;
  }

  removePackageNameFromDisabledPackages(packageName) {
    return lumine.config.removeAtKeyPath("core.disabledPackages", packageName);
  }

  // Emits the appropriate event for the given package.
  //
  // All events are either of the form `theme-foo` or `package-foo` depending on
  // whether the event is for a theme or a normal package. This method standardizes
  // the logic to determine if a package is a theme or not and formats the event
  // name appropriately.
  //
  // eventName - The event name suffix {String} of the event to emit.
  // pack - The package for which the event is being emitted.
  // error - Any error information to be included in the case of an error.
  emitPackageEvent(eventName, pack, error) {
    const theme =
      pack.theme != null ? pack.theme : pack.metadata != null ? pack.metadata.theme : undefined;
    eventName = theme ? `theme-${eventName}` : `package-${eventName}`;
    return this.emitter.emit(eventName, { pack, error, coordinate: packageCoordinate(pack) });
  }

  on(selectors, callback) {
    const subscriptions = new CompositeDisposable();
    for (let selector of Array.from(selectors.split(" "))) {
      subscriptions.add(this.emitter.on(selector, callback));
    }
    return subscriptions;
  }
};
