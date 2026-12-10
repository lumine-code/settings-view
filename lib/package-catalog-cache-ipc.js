const { randomUUID } = require("node:crypto");
const requireCore = require("./require-core");

function getCatalogCacheService() {
  try {
    if (requireCore("get-window-load-settings")().packageCatalogCacheVersion !== 1) return null;
  } catch {
    // Older editors and standalone clients may have no workspace bootstrap.
    return null;
  }
  const { ipcRenderer } = require("electron");
  return (request) => ipcRenderer.invoke("lumine:package-catalog-cache", request);
}

async function beginCatalogRefresh(invoke, sources, { signal, publicationSignal, canPublish }) {
  const id = randomUUID();
  if (!(await invoke({ type: "begin", id, sources }))) {
    throw new Error("Could not begin the package catalog refresh.");
  }

  let cancellation;
  let abandonment;
  let finished = false;
  const abandon = () => {
    abandonment ??= invoke({ type: "abandon", id }).catch(() => {});
  };
  const cancel = () => {
    if (!canPublish()) abandon();
    else cancellation ??= invoke({ type: "cancel", id }).catch(() => {});
  };

  signal?.addEventListener("abort", cancel, { once: true });
  publicationSignal?.addEventListener("abort", abandon, { once: true });
  if (publicationSignal?.aborted || !canPublish()) abandon();
  else if (signal?.aborted) cancel();

  return {
    async commit(catalog, manifests, cancelled) {
      if (cancelled) await cancellation;
      if (abandonment || !canPublish()) return null;
      const { packages, catalogErrors, lastFetch } = catalog;
      const result = await invoke({
        type: "commit",
        id,
        cancelled,
        packages,
        catalogErrors,
        manifests,
        lastFetch,
      });
      finished = result.published || result.superseded;
      return result;
    },
    async dispose() {
      signal?.removeEventListener("abort", cancel);
      publicationSignal?.removeEventListener("abort", abandon);
      if (!finished) abandon();
      await abandonment;
    },
  };
}

module.exports = { beginCatalogRefresh, getCatalogCacheService };
