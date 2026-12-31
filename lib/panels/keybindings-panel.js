const readInput = require("../settings/read-input");
const stopCommandPropagation = require("../controls/stop-command-propagation");
const {
  formatPackageName,
  AnimationFrame,
  CompositeDisposable,
  Disposable,
  TextEditor,
  ListViewport,
} = require("lumine");
const etch = require("@lumine-code/etch");
const { dom } = etch;
const path = require("path");
const focusWithHiddenContent = require("../controls/focus-with-hidden-content");
const PanelRefresh = require("../controls/panel-refresh");

module.exports = class KeybindingsPanel {
  static synchronousRenderLimit() {
    return 100;
  }

  static renderBatchSize() {
    return 50;
  }

  constructor() {
    this.activeSourceFilter = "all";
    this.copyFeedbackTimeouts = new Set();
    this.renderFrame = new AnimationFrame();
    this.renderNextBatch = null;
    etch.initialize(this);

    this.refs.searchEditor.element.setAttribute("aria-label", "Search keybindings");
    this.sourceFilterButtons = {
      all: this.refs.allSourceFilter,
      user: this.refs.userSourceFilter,
      core: this.refs.coreSourceFilter,
      packages: this.refs.packagesSourceFilter,
    };
    for (const [filter, button] of Object.entries(this.sourceFilterButtons)) {
      button.dataset.sourceFilter = filter;
    }
    this.updateSourceFilterButtons();

    this.disposables = new CompositeDisposable(
      this.renderFrame,
      lumine.views.addWindowParticipant(this.element, this),
    );
    this.disposables.add(this.handlePanelEvents());
    for (const button of [this.refs.openKeymapButton, this.refs.resolverButton]) {
      const label = button.textContent.trim();
      button.setAttribute("aria-label", label);
      this.disposables.add(lumine.tooltips.add(button, { title: label }));
    }
    this.navigation = lumine.scrollbars.bindNavigation(this.element, {
      wheel: true,
      // Programmatic movement can precede the native scroll notification.
      onScroll: () => this.viewport?.update(),
    });
    this.disposables.add(
      this.navigation,
      lumine.commands.add(
        this.element,
        stopCommandPropagation({
          "core:cancel": () => this.clearSearch(),
        }),
      ),
    );

    this.platformPattern = new RegExp(`\\.platform-${RegExp.escape(process.platform)}\\b`);

    this.refresh = new PanelRefresh(this.element, () => {
      if (this.keymapsDirty) this.loadKeyBindings();
      else this.filterKeyBindings();
    });
    // The pane can switch tabs after a frame is queued. A retained pane
    // keeps its dimensions, so a resize need not restart this batch.
    this.visibleBatch = new PanelRefresh(this.element, () => this.renderNextBatch?.());
    const reload = () => {
      this.keymapsDirty = true;
      this.refresh.request();
    };
    this.disposables.add(
      this.refresh,
      this.visibleBatch,
      this.refs.searchEditor.onDidStopChanging(() => {
        if (this.filteredRevision !== this.refs.searchEditor.getBuffer().getTextRevision())
          this.refresh.request();
      }),
      lumine.keymaps.onDidReloadKeymap(reload),
      lumine.keymaps.onDidUnloadKeymap(reload),
    );
    this.loadKeyBindings();
  }

  destroy() {
    this.viewport?.dispose();
    this.viewportRows = null;
    this.renderNextBatch = null;
    for (const timeout of this.copyFeedbackTimeouts) clearTimeout(timeout);
    this.copyFeedbackTimeouts.clear();
    this.disposables.dispose();
    return etch.destroy(this);
  }

  update() {}

  render() {
    return dom(
      "div",
      { className: "panels-item", tabIndex: "-1", dataset: { scrollbarKind: "panel" } },
      dom("h1", { className: "panel-title icon icon-keyboard" }, dom("span", null, "Keybindings")),
      dom(
        "section",
        { className: "keybinding-panel section" },
        dom(
          "div",
          { className: "keybindings-actions" },
          dom(
            "button",
            {
              ref: "openKeymapButton",
              type: "button",
              className: "btn btn-default icon icon-file-code",
            },
            dom("span", null, "Open Keymap"),
          ),
          dom(
            "button",
            { ref: "resolverButton", type: "button", className: "btn btn-default icon icon-pulse" },
            dom("span", null, "Keybinding Resolver"),
          ),
        ),
        dom(
          "p",
          { className: "text text-subtle keybindings-help" },
          "Search registered shortcuts, copy an override, or inspect context-dependent resolution.",
        ),
        dom(
          "div",
          { className: "keybindings-search-row" },
          dom(
            "div",
            { className: "editor-container" },
            dom(TextEditor, {
              mini: true,
              ref: "searchEditor",
              placeholderText: "Search shortcuts, commands, contexts, or sources",
            }),
          ),
          dom("button", {
            ref: "clearSearchButton",
            type: "button",
            className: "btn btn-default close-icon icon icon-x native-key-bindings",
            attributes: { "aria-label": "Clear keybindings search" },
            title: "Clear search",
          }),
        ),
        dom(
          "div",
          {
            ref: "sourceFilters",
            className: "btn-group keybindings-source-filters",
            role: "group",
            attributes: { "aria-label": "Filter keybindings by source" },
          },
          dom(
            "button",
            { ref: "allSourceFilter", type: "button", className: "btn selected" },
            "All",
          ),
          dom("button", { ref: "userSourceFilter", type: "button", className: "btn" }, "User"),
          dom("button", { ref: "coreSourceFilter", type: "button", className: "btn" }, "Core"),
          dom(
            "button",
            { ref: "packagesSourceFilter", type: "button", className: "btn" },
            "Packages",
          ),
        ),
        dom("div", {
          ref: "resultStatus",
          className: "keybindings-result-status text-subtle",
          role: "status",
          attributes: { "aria-live": "polite" },
        }),
        dom("div", {
          ref: "emptyState",
          className: "alert alert-info icon icon-search keybindings-empty-state",
        }),
        dom(
          "table",
          {
            ref: "keybindingsTable",
            className: "native-key-bindings table text keybindings-table",
          },
          dom("caption", { className: "sr-only" }, "Registered keybindings"),
          dom("col", { className: "keystroke" }),
          dom("col", { className: "command" }),
          dom("col", { className: "source" }),
          dom("col", { className: "selector" }),
          dom("col", { className: "actions" }),
          dom(
            "thead",
            null,
            dom(
              "tr",
              null,
              dom("th", { className: "keystroke", scope: "col" }, "Shortcut"),
              dom("th", { className: "command", scope: "col" }, "Command"),
              dom("th", { className: "source", scope: "col" }, "Source"),
              dom("th", { className: "selector", scope: "col" }, "Context"),
              dom("th", { className: "actions", scope: "col" }, "Actions"),
            ),
          ),
          dom("tbody", { ref: "keybindingRows" }),
        ),
      ),
    );
  }

  handlePanelEvents() {
    const openKeymapHandler = () => {
      lumine.commands.dispatch(
        lumine.views.getView(lumine.workspace),
        "application:open-your-keymap",
      );
    };
    const resolverHandler = () => {
      lumine.commands.dispatch(
        lumine.views.getView(lumine.workspace),
        "keybinding-resolver:toggle",
      );
    };
    const clearSearchHandler = () => this.clearSearch();
    const sourceFilterHandler = (event) => {
      const button = event.target.closest("button");
      if (button && button.dataset.sourceFilter) this.setSourceFilter(button.dataset.sourceFilter);
    };

    this.refs.openKeymapButton.addEventListener("click", openKeymapHandler);
    this.refs.resolverButton.addEventListener("click", resolverHandler);
    this.refs.clearSearchButton.addEventListener("click", clearSearchHandler);
    this.refs.sourceFilters.addEventListener("click", sourceFilterHandler);

    return new CompositeDisposable(
      new Disposable(() =>
        this.refs.openKeymapButton.removeEventListener("click", openKeymapHandler),
      ),
      new Disposable(() => this.refs.resolverButton.removeEventListener("click", resolverHandler)),
      new Disposable(() =>
        this.refs.clearSearchButton.removeEventListener("click", clearSearchHandler),
      ),
      new Disposable(() =>
        this.refs.sourceFilters.removeEventListener("click", sourceFilterHandler),
      ),
    );
  }

  loadKeyBindings() {
    this.keymapsDirty = false;
    this.coreKeymapsPath = path.join(lumine.application.getResourcePath(), "keymaps");
    this.userKeymapPath = lumine.keymaps.getUserKeymapPath();
    this.sourceLabelsByPath = new Map();
    this.keyBindings = lumine.keymaps.getKeyBindings();
    this.filterKeyBindings();
  }

  sourceFor(filePath) {
    if (this.sourceLabelsByPath.has(filePath)) return this.sourceLabelsByPath.get(filePath);
    const source = determineSource(filePath, this.coreKeymapsPath, this.userKeymapPath);
    this.sourceLabelsByPath.set(filePath, source);
    return source;
  }

  focus() {
    if (this.viewport) return this.refs.searchEditor.element.focus({ preventScroll: true });
    focusWithHiddenContent(this.refs.searchEditor.element, [this.refs.keybindingsTable]);
  }

  show() {
    this.element.style.display = "";
    this.refresh.flush();
    this.scheduleRenderBatch();
  }

  clearSearch() {
    if (this.refs.searchEditor.getBuffer().getLength()) this.refs.searchEditor.setText("");
    this.filterKeyBindings();
    this.focus();
  }

  setSourceFilter(filter) {
    this.activeSourceFilter = filter;
    this.updateSourceFilterButtons();
    this.filterKeyBindings();
  }

  updateSourceFilterButtons() {
    for (const [filter, button] of Object.entries(this.sourceFilterButtons)) {
      const selected = filter === this.activeSourceFilter;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", selected ? "true" : "false");
    }
  }

  filterKeyBindings(
    keyBindings = this.keyBindings,
    filterString = readInput(this.refs.searchEditor),
  ) {
    this.filteredRevision = this.refs.searchEditor.getBuffer().getTextRevision();
    if (filterString === null) return this.renderKeyBindings([], "");
    const keywords = filterString.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const visibleBindings = keyBindings
      .filter((binding) => {
        if (!this.showSelector(binding.selector)) return false;

        let source;
        if (this.activeSourceFilter !== "all" || keywords.length > 0) {
          source = this.sourceFor(binding.source);
          if (!this.matchesSourceFilter(source)) return false;
        }
        if (keywords.length === 0) return true;

        const fields = [binding.selector, binding.keystrokes, binding.command, source]
          .filter(Boolean)
          .map((field) => String(field).toLowerCase());
        return keywords.every((keyword) =>
          fields.some((field) => this.fieldMatches(field, keyword)),
        );
      })
      .sort(this.compareKeyBindings);

    this.renderKeyBindings(visibleBindings, filterString);
    return visibleBindings;
  }

  renderKeyBindings(bindings, filterString) {
    const preserve =
      filterString === this.lastFilterString && this.activeSourceFilter === this.lastSource;
    this.lastFilterString = filterString;
    this.lastSource = this.activeSourceFilter;
    if (!preserve) {
      this.navigation.interrupt();
      delete this.scrollPosition;
      this.element.scrollTop = 0;
    }
    if (bindings.length <= 200 || !this.viewport) {
      this.viewport?.dispose();
      this.viewport = null;
      this.viewportRows = null;
      this.refs.keybindingRows.replaceChildren();
      this.refs.keybindingRows.inert = false;
    } else if (!preserve) {
      // Keep the previous rows visible until the scheduled replacement,
      // without accepting a Copy click for the previous filter.
      this.refs.keybindingRows.inert = true;
    }
    this.refs.keybindingsTable.setAttribute("aria-rowcount", String(bindings.length + 1));
    let groupCounts;
    let index = 0;
    const appendBatch = () => {
      // Only group shortcuts for a result that reaches its first paint.
      if (!groupCounts) {
        groupCounts = new Map();
        for (const { keystrokes } of bindings)
          groupCounts.set(keystrokes, (groupCounts.get(keystrokes) || 0) + 1);
      }
      const fragment = this.element.ownerDocument.createDocumentFragment();
      const end = Math.min(index + KeybindingsPanel.renderBatchSize(), bindings.length);
      while (index < end) {
        const binding = bindings[index++];
        const shortcutRowSpan = groupCounts.get(binding.keystrokes);
        const renderShortcut = groupCounts.delete(binding.keystrokes);
        fragment.appendChild(
          this.elementForKeyBinding(binding, { renderShortcut, shortcutRowSpan }),
        );
      }
      this.refs.keybindingRows.appendChild(fragment);
    };

    this.updateResultState(bindings.length, filterString);
    if (bindings.length > 200) {
      this.renderNextBatch = () => {
        this.renderNextBatch = null;
        this.viewport ??= new ListViewport(this.element, this.refs.keybindingRows, {
          // Narrow layouts stack the five cells, including the copy action.
          estimate:
            this.element.ownerDocument.defaultView.getComputedStyle(this.refs.keybindingsTable)
              .display === "block"
              ? 160
              : 44,
          key: (entry) => entry.key,
          mount: (entry, index) => {
            const row = this.elementForKeyBinding(entry.binding, { current: () => entry.binding });
            row.setAttribute("aria-rowindex", String(index + 2));
            return {
              element: row,
              rebind(next, nextIndex) {
                entry = next;
                if (index !== nextIndex) {
                  index = nextIndex;
                  row.setAttribute("aria-rowindex", String(index + 2));
                }
              },
            };
          },
          spacer: () => {
            const tr = this.element.ownerDocument.createElement("tr");
            tr.className = "keybindings-gap";
            const td = this.element.ownerDocument.createElement("td");
            td.colSpan = 5;
            tr.append(td);
            return tr;
          },
          afterRender: (indices) => this.syncShortcutGroups(indices),
        });
        // A reload can recreate binding objects. Keep the row, its measured
        // height and focus when the shortcut and its source are unchanged.
        // An identical binding can occur more than once.
        const occurrences = new Map();
        const rows = bindings.map((binding) => {
          const identity = JSON.stringify([
            binding.keystrokes,
            binding.command,
            binding.selector,
            binding.source,
            this.sourceFor(binding.source),
          ]);
          const occurrence = occurrences.get(identity) ?? 0;
          occurrences.set(identity, occurrence + 1);
          return { key: identity + occurrence, binding };
        });
        const previous = this.viewportRows;
        if (
          preserve &&
          previous?.length === rows.length &&
          rows.every((row, i) => row.key === previous[i].key)
        ) {
          // A forced refill after a distant reveal can introduce unmeasured
          // rows above the anchor. Keep the current window and pass only the
          // fresh binding objects to its Copy handlers.
          for (let i = 0; i < rows.length; i++) previous[i].binding = rows[i].binding;
          this.viewport.update();
        } else {
          this.viewportRows = rows;
          this.viewport.setItems(rows, { preserve });
        }
        this.refs.keybindingRows.inert = false;
      };
      this.scheduleRenderBatch();
    } else if (bindings.length <= KeybindingsPanel.synchronousRenderLimit()) {
      this.renderFrame.cancel();
      this.renderNextBatch = null;
      while (index < bindings.length) appendBatch();
    } else {
      this.renderNextBatch = () => {
        appendBatch();
        if (index < bindings.length) this.scheduleRenderBatch();
        else this.renderNextBatch = null;
      };
      this.scheduleRenderBatch();
    }
  }

  // A shortcut can span the top edge of the window. Repeat it on the
  // first mounted row and never let a rowspan cross a spacer or pinned row.
  syncShortcutGroups(indices) {
    let first, previous, count;
    const finish = () => {
      if (first && first.firstElementChild.rowSpan !== count)
        first.firstElementChild.rowSpan = count;
    };
    for (const index of indices) {
      const row = this.viewport.elementAt(index);
      const cell = row.firstElementChild;
      const continuation =
        previous === index - 1 && first?.dataset.keystrokes === row.dataset.keystrokes;
      cell.classList.toggle("keybinding-mobile-shortcut", continuation);
      if (continuation) {
        cell.removeAttribute("rowspan");
        count++;
      } else {
        finish();
        first = row;
        count = 1;
      }
      previous = index;
    }
    finish();
  }

  scheduleRenderBatch() {
    if (!this.renderNextBatch) return;
    this.visibleBatch.cancel();
    if (this.element.style.display === "none") this.renderFrame.cancel();
    else
      this.renderFrame.schedule(this.element.ownerDocument.defaultView, () =>
        this.visibleBatch.request(),
      );
  }

  didAttachToWindow() {
    this.viewport?.update();
    this.scheduleRenderBatch();
  }

  fieldMatches(field, keyword) {
    return field.includes(keyword) || Boolean(lumine.tools.fuzzyMatcher.match(field, keyword));
  }

  compareKeyBindings(a, b) {
    return (
      String(a.keystrokes).localeCompare(String(b.keystrokes)) ||
      String(a.command).localeCompare(String(b.command)) ||
      String(a.selector).localeCompare(String(b.selector))
    );
  }

  matchesSourceFilter(source) {
    if (this.activeSourceFilter === "all") return true;
    if (this.activeSourceFilter === "user") return source === "User";
    if (this.activeSourceFilter === "core") return source === "Core";
    return source !== "User" && source !== "Core" && source !== "Unknown";
  }

  updateResultState(count, filterString) {
    const hasQuery = Boolean(filterString.trim());
    this.refs.clearSearchButton.classList.toggle("is-hidden", !hasQuery);
    this.refs.keybindingsTable.style.display = count > 0 ? "" : "none";
    this.refs.emptyState.style.display = count === 0 ? "" : "none";

    if (count === 0) {
      this.refs.resultStatus.textContent = "No matching keybindings.";
      this.refs.emptyState.textContent = "No keybindings match this search and source filter.";
    } else if (hasQuery || this.activeSourceFilter !== "all") {
      this.refs.resultStatus.textContent = `${count} matching ${count === 1 ? "keybinding" : "keybindings"}.`;
    } else {
      this.refs.resultStatus.textContent = `${count} registered ${count === 1 ? "keybinding" : "keybindings"}.`;
    }
  }

  showSelector(selector) {
    const segments = selector ? selector.split(",") : [];
    return segments.some(
      (segment) => !segment.includes(".platform-") || this.platformPattern.test(segment),
    );
  }

  elementForKeyBinding(keyBinding, { renderShortcut = true, shortcutRowSpan = 1, current } = {}) {
    const document = this.element.ownerDocument;
    const { selector, keystrokes, command } = keyBinding;
    const source = this.sourceFor(keyBinding.source);
    const tr = document.createElement("tr");
    tr.dataset.selector = selector;
    tr.dataset.keystrokes = keystrokes;
    tr.dataset.command = command;

    const keystrokeTd = this.createShortcutCell(keystrokes);
    if (renderShortcut) {
      keystrokeTd.rowSpan = shortcutRowSpan;
    } else {
      keystrokeTd.classList.add("keybinding-mobile-shortcut");
    }
    tr.appendChild(keystrokeTd);

    const commandTd = this.createCell("command", "Command");
    commandTd.textContent = command;
    commandTd.title = command;
    tr.appendChild(commandTd);

    const sourceTd = this.createCell("source", "Source");
    if (source === "User") {
      const sourceBadge = document.createElement("span");
      sourceBadge.classList.add("badge", "badge-info", "keybinding-source-badge");
      sourceBadge.textContent = source;
      sourceTd.appendChild(sourceBadge);
    } else {
      sourceTd.textContent = source;
    }
    tr.appendChild(sourceTd);

    const selectorTd = this.createCell("selector", "Context");
    selectorTd.textContent = selector;
    selectorTd.title = selector;
    tr.appendChild(selectorTd);

    const actionsTd = this.createCell("actions", "Actions");
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.classList.add("btn", "btn-xs", "icon", "icon-clippy", "copy-keybinding");
    copyButton.textContent = "Copy";
    copyButton.setAttribute("aria-label", `Copy override for ${keystrokes}`);
    copyButton.addEventListener("click", () =>
      this.copyKeyBinding(current ? current() : keyBinding, copyButton),
    );
    actionsTd.appendChild(copyButton);
    tr.appendChild(actionsTd);

    return tr;
  }

  createCell(className, label) {
    const cell = this.element.ownerDocument.createElement("td");
    cell.classList.add(className);
    cell.dataset.label = label;
    return cell;
  }

  createShortcutCell(keystrokes) {
    const cell = this.createCell("keystroke", "Shortcut");
    const key = this.element.ownerDocument.createElement("kbd");
    key.textContent = keystrokes;
    cell.appendChild(key);
    return cell;
  }

  copyKeyBinding({ selector, keystrokes, command }, button) {
    const keymapExtension = path.extname(lumine.keymaps.getUserKeymapPath());
    const escapeCSON = (input) => {
      return JSON.stringify(input).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'");
    };
    const content =
      keymapExtension === ".cson"
        ? `'${escapeCSON(selector)}':\n  '${escapeCSON(keystrokes)}': '${escapeCSON(command)}'`
        : `${JSON.stringify(selector)}: {\n  ${JSON.stringify(keystrokes)}: ${JSON.stringify(command)}\n}`;
    lumine.clipboard.write(content);

    button.textContent = "Copied";
    button.classList.add("copied");
    const timeout = setTimeout(() => {
      this.copyFeedbackTimeouts.delete(timeout);
      if (button.isConnected) {
        button.textContent = "Copy";
        button.classList.remove("copied");
      }
    }, 1200);
    this.copyFeedbackTimeouts.add(timeout);
  }

  static determineSource(filePath) {
    return determineSource(
      filePath,
      path.join(lumine.application.getResourcePath(), "keymaps"),
      lumine.keymaps.getUserKeymapPath(),
    );
  }
};

function determineSource(filePath, coreKeymapsPath, userKeymapPath) {
  if (!filePath || typeof filePath !== "string") return "Unknown";
  if (filePath === coreKeymapsPath || filePath.startsWith(coreKeymapsPath + path.sep))
    return "Core";
  if (filePath === userKeymapPath) return "User";

  const pathParts = filePath.split(path.sep);
  const packageName = pathParts[pathParts.length - 3] || "";
  return packageName ? formatPackageName(packageName) : "Unknown";
}
