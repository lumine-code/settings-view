const readInput = require("./read-input");
const { byNamespace } = require("../navigation");
const { formatPackageName, CompositeDisposable, Disposable } = require("lumine");
const CollapsibleSectionPanel = require("./collapsible-section-panel");
const PredefinedValuesEditor = require("./predefined-values-editor");
const PanelRefresh = require("../controls/panel-refresh");
const { createSelectBox, forElement: selectBoxForElement } = require("../controls/select-box");
const { getSettingDescription } = require("../controls/rich-description");
const { getSettingTitle } = require("../controls/rich-title");
const { scopeResolutionDetailsForKeyPath } = require("./scope-resolution");
const scopeContext = require("./scope-context");
const bindModifiedFilter = require("./modified-filter");

module.exports = class SettingsPanel extends CollapsibleSectionPanel {
  constructor(options = {}) {
    super();
    this.element = document.createElement("section");
    this.element.classList.add("section", "settings-panel");
    this.options = options;
    this.disposables = new CompositeDisposable();
    this.renderDisposables = null;
    this.pendingEditorChanges = new Map();
    this.disposables.add(
      scopeContext.onDidChange(() => this.updateForScope()),
      scopeContext.onDidChangeTarget(() => this.updateForScope()),
    );
    this.reload();
  }

  reload() {
    this.flushPendingChanges();
    this.renderDisposables?.dispose();
    this.renderDisposables = new CompositeDisposable();
    this.settingObservers = new Map();
    this.element.replaceChildren();

    const namespace = this.options.namespace;
    const schema = lumine.config.getSchema(namespace);
    const properties = schema?.properties || {};
    const settings = {};
    const baseSettings = this.getSettingState(namespace).value || {};
    const names = new Set([...Object.keys(properties), ...Object.keys(baseSettings)]);
    const states = new Map();
    for (const name of names) {
      const propertySchema = properties[name];
      if (propertySchema?.hidden) continue;
      const keyPath = `${namespace}.${name}`;
      const state = this.getSettingState(keyPath);
      states.set(keyPath, state);
      settings[name] = state.value;
    }

    // Building, binding and refreshing the controls share one inspection per key.
    this.scopeUpdateStates = states;
    try {
      this.element.appendChild(this.elementForSettings(namespace, settings));
      this.renderDisposables.add(
        this.bindScopeSelector(),
        this.bindScopeOverflow(),
        this.bindScopeOverrides(),
        this.bindInputFields(),
        this.bindSelectFields(),
        this.bindEditors(),
        this.bindTooltips(),
        this.bindSettingKeys(),
        this.handleEvents(),
      );
      this.updateForScope(states);
    } finally {
      this.scopeUpdateStates = null;
    }
  }

  destroy() {
    clearTimeout(this.copiedTimeout);
    this.flushPendingChanges();
    this.renderDisposables?.dispose();
    this.disposables.dispose();
    this.element.remove();
  }

  updateForScope(states = new Map()) {
    this.updatingScope = true;
    this.flushPendingChanges();
    const selector = scopeContext.get();
    const local = scopeContext.getTarget() === "window";
    const localButton = this.scopeTools?.querySelector(".settings-local-toggle");
    if (localButton) {
      localButton.classList.toggle("selected", local);
      localButton.setAttribute("aria-pressed", String(local));
    }
    const selectorEditorElement = this.scopeTools?.querySelector(".settings-scope-editor");
    const selectorEditor = PredefinedValuesEditor.forElement(selectorEditorElement);
    const selectorText = selector || "";
    if (
      selectorEditor &&
      selectorEditor.getText() !== null &&
      selectorEditor.getText() !== selectorText
    ) {
      selectorEditor.setText(selectorText);
    }
    selectorEditor?.setInvalid(false);
    const scopeError = this.scopeTools?.querySelector(".settings-scope-error");
    if (scopeError) scopeError.textContent = "";

    this.scopeUpdateStates = states;
    const stateFor = (keyPath) => this.getCurrentSettingState(keyPath);

    try {
      for (const toggle of this.element.querySelectorAll(".scope-override-toggle")) {
        const keyPath = toggle.dataset.settingKey;
        this.updateSettingControls(keyPath, stateFor(keyPath), toggle.parentElement);
      }

      for (const warning of this.element.querySelectorAll(".setting-override-warning")) {
        this.updateOverrideMessage(warning.dataset.settingKey, warning);
      }

      for (const [keyPath, callbacks] of this.settingObservers) {
        const value = stateFor(keyPath).value;
        for (const callback of callbacks) callback(value);
      }
    } finally {
      this.updatingScope = false;
      this.scopeUpdateStates = null;
    }
  }

  getSettingState(name) {
    const selector = scopeContext.get();
    const local = scopeContext.getTarget() === "window";
    const inspection = lumine.config.inspect(name, { local, scopeSelector: selector });
    const defaultValue = inspection.editableInheritedValue;
    return {
      inspection,
      value: inspection.editableValue,
      defaultValue,
      isDefault: !inspection.hasOverride,
      hasProjectOverride: inspection.projectValue !== undefined,
      allowEditing: !local || inspection.allowLocal,
    };
  }

  getCurrentSettingState(name) {
    if (!this.scopeUpdateStates) return this.getSettingState(name);
    let state = this.scopeUpdateStates.get(name);
    if (!state) {
      state = this.getSettingState(name);
      this.scopeUpdateStates.set(name, state);
    }
    return state;
  }

  updateSettingControls(name, state = this.getCurrentSettingState(name), group) {
    const selector = scopeContext.get();
    const local = scopeContext.getTarget() === "window";
    group ??= this.element.querySelector(`.control-group[data-setting-key="${CSS.escape(name)}"]`);
    if (!group) return;
    const toggle = group.querySelector(":scope > .scope-override-toggle");
    if (toggle) {
      toggle.checked = state.inspection.hasOverride;
      toggle.disabled = !state.allowEditing;
      toggle.hidden = !state.allowEditing;
      toggle.setAttribute(
        "aria-label",
        `Override ${name}${selector ? ` in ${selector}` : ""}${local ? " in this window" : ""}. ${toggle.dataset.resolutionLabel}.`,
      );
      this.updateScopeOverrideControls(group, state.inspection.hasOverride && state.allowEditing);
    }
    const localUnavailable = group.querySelector(":scope > .setting-local-unavailable");
    if (localUnavailable) localUnavailable.hidden = state.allowEditing;
  }

  updateOverrideMessage(name, message) {
    const state = this.getCurrentSettingState(name);
    message ??= this.element.querySelector(
      `div.setting-override-warning[data-setting-key="${CSS.escape(name)}"]`,
    );
    if (!message) return;
    message.style.display = state.hasProjectOverride ? "block" : "none";
    message.textContent =
      scopeContext.getTarget() === "window"
        ? "A project-specific setting overrides this value. Changing it may have no effect in this window."
        : "A project-specific setting overrides this value. Changes are saved globally but may have no effect in this window.";
  }

  elementForSettings(namespace, settings) {
    if (!settings || Object.keys(settings).length === 0) {
      return document.createDocumentFragment();
    }

    let { title } = this.options;
    const includeTitle = this.options.includeTitle != null ? this.options.includeTitle : true;
    if (includeTitle) {
      if (title == null) {
        title = `${formatPackageName(namespace)} Settings`;
      }
    } else {
      if (title == null) {
        title = "Settings";
      }
    }

    const icon = this.options.icon != null ? this.options.icon : "gear";
    const sortedSettings = this.sortSettings(namespace, settings);

    const container = document.createElement("div");
    container.classList.add("section-container");

    const chapters = includeTitle && byNamespace.get(namespace)?.chapters;
    const headingRow = document.createElement("div");
    headingRow.classList.add("settings-heading-row");
    if (chapters) container.classList.add("settings-chapters");
    else if (includeTitle) headingRow.classList.add("panel-title");
    if (!chapters) {
      const heading = document.createElement(includeTitle ? "h1" : "h2");
      heading.classList.add("settings-heading-label", "icon", `icon-${icon}`);
      heading.textContent = title;
      headingRow.appendChild(heading);
    }

    const filters = document.createElement("div");
    this.renderDisposables.add(
      bindModifiedFilter(filters, (modifiedOnly) =>
        container.classList.toggle("modified-only", modifiedOnly),
      ),
    );
    const tools = (this.scopeTools = document.createElement("div"));
    tools.className = "settings-scope-tools";
    const more = document.createElement("button");
    more.type = "button";
    more.className = "settings-scope-more btn";
    more.textContent = "⋯";
    more.setAttribute("aria-label", "Scope and filters");
    more.setAttribute("aria-expanded", "false");
    tools.append(more, this.scopeSelectorElement(filters));
    headingRow.appendChild(tools);
    container.appendChild(headingRow);

    const inspect = (key) => this.getCurrentSettingState(key).inspection;
    const remaining = new Set(sortedSettings);
    const addChapter = (label, names) => {
      const body = document.createElement("div");
      body.className = "section-body";
      const text = document.createElement("span");
      text.textContent = label;
      for (const name of names) {
        if (!remaining.delete(name)) continue;
        const keyPath = namespace + "." + name;
        body.appendChild(
          elementForSetting(namespace, name, settings[name], {
            inspection: inspect(keyPath),
            inspect,
            chapterTitle: label ? text : null,
          }),
        );
      }
      if (!label) return container.appendChild(body);
      if (!body.childElementCount) return;
      const section = document.createElement("section");
      section.className = "settings-chapter";
      const header = document.createElement("h2");
      header.classList.add("panel-title", "icon", "icon-" + icon);
      header.appendChild(text);
      section.append(header, body);
      container.appendChild(section);
    };
    if (chapters) {
      for (const [label, ...names] of chapters) addChapter(label, names);
      addChapter("Other", remaining);
    } else addChapter(null, remaining);

    const empty = document.createElement("div");
    empty.className = "settings-modified-empty";
    const message = document.createElement("p");
    message.className = "text-subtle";
    message.textContent = "No modified settings in this scope.";
    empty.appendChild(message);
    container.appendChild(empty);

    return container;
  }

  sortSettings(namespace, settings) {
    return sortSettings(namespace, settings);
  }

  getKnownScopeSelectors() {
    const selectorsByIdentity = new Map();
    for (const selector of lumine.config.getScopeSelectors()) {
      selectorsByIdentity.set(lumine.config.validateScopeSelector(selector).join(","), selector);
    }
    for (const grammar of [lumine.grammars.nullGrammar, ...lumine.grammars.getGrammars()]) {
      if (grammar?.scopeName) {
        const selector = `.${grammar.scopeName}`;
        selectorsByIdentity.set(lumine.config.validateScopeSelector(selector).join(","), selector);
      }
    }
    return [...new Set(selectorsByIdentity.values())].sort();
  }

  getScopePredefinedValues({ loading = false, selectors = null } = {}) {
    if (!loading && selectors == null) selectors = this.getKnownScopeSelectors();
    return [
      { value: "", label: "Default" },
      ...(loading
        ? []
        : selectors.map((selector) => ({
            value: selector,
            label: selector,
          }))),
    ];
  }

  scopeSelectorElement(filters) {
    const wrapper = document.createElement("div");
    wrapper.classList.add("settings-scope-control");
    wrapper.appendChild(this.localButtonElement());
    const current = scopeContext.get();
    const loading = !lumine.packages.hasActivatedInitialPackages();
    const selectors = loading ? [] : this.getKnownScopeSelectors();
    const selectorEditor = new PredefinedValuesEditor({
      text: current || "",
      placeholderText: "Default (*)",
      values: this.getScopePredefinedValues({ loading, selectors }),
      loading,
      loadingText: "Loading scopes…",
      ariaLabel: "Scope selector",
      buttonLabel: "Choose a recognized scope",
    });
    selectorEditor.scopeOptionsSignature = `${loading}:${selectors.join("\0")}`;
    selectorEditor.element.classList.add("settings-scope-editor");
    wrapper.append(selectorEditor.element, filters);

    const error = document.createElement("div");
    error.classList.add("text-error", "settings-scope-error");
    wrapper.appendChild(error);

    return wrapper;
  }

  localButtonElement() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn settings-local-toggle";
    button.textContent = "Local";
    const toggle = () =>
      scopeContext.setTarget(scopeContext.getTarget() === "window" ? "global" : "window");
    button.addEventListener("click", toggle);
    this.renderDisposables.add(
      new Disposable(() => button.removeEventListener("click", toggle)),
      lumine.tooltips.add(button, {
        title:
          "Edit settings for this window until reload or close. Turn off to edit global settings.",
      }),
    );
    return button;
  }

  bindScopeOverflow() {
    const more = this.element.querySelector(".settings-scope-more");
    if (!more) return new Disposable(() => {});
    const tools = more.parentElement;
    const picker = PredefinedValuesEditor.forElement(tools.querySelector(".settings-scope-editor"));
    const controls = tools.querySelector(".settings-scope-control");
    controls.id = `${picker.button.id}-scope-controls`;
    more.setAttribute("aria-controls", controls.id);
    let open;
    const close = () => {
      if (!open) return;
      open.dispose();
      open = null;
      more.setAttribute("aria-expanded", "false");
    };
    const toggle = () => {
      if (open) return close();
      const doc = more.ownerDocument;
      const listeners = new doc.defaultView.AbortController();
      const dismiss = (event) => {
        if (tools.contains(event.target)) return;
        // The selector list is mounted in the window's context view.
        const list = doc.getElementById(picker.button.getAttribute("aria-controls"));
        if (!list?.contains(event.target)) close();
      };
      for (const type of ["pointerdown", "focusin"]) {
        doc.addEventListener(type, dismiss, { capture: true, signal: listeners.signal });
      }
      const resize = new doc.defaultView.ResizeObserver(() => {
        if (!more.getClientRects().length) close();
      });
      resize.observe(tools);
      open = new CompositeDisposable(
        new Disposable(() => listeners.abort()),
        new Disposable(() => resize.disconnect()),
        lumine.commands.add(tools, "core:cancel", (event) => {
          event.stopPropagation();
          close();
          more.focus({ preventScroll: true });
        }),
      );
      more.setAttribute("aria-expanded", "true");
      picker.focus();
    };
    more.addEventListener("click", toggle);
    return new Disposable(() => {
      more.removeEventListener("click", toggle);
      close();
    });
  }

  bindScopeSelector() {
    const selectorEditorElement = this.element.querySelector(".settings-scope-editor");
    const error = this.element.querySelector(".settings-scope-error");
    const selectorEditor = PredefinedValuesEditor.forElement(selectorEditorElement);
    if (!selectorEditor || !error) {
      return new Disposable(() => {});
    }
    const commitInput = (text) => {
      const selector = text.trim();
      try {
        if (selector) lumine.config.validateScopeSelector(selector);
        error.textContent = "";
        selectorEditor.setInvalid(false);
        scopeContext.set(selector || null);
        if (selector === "*") selectorEditor.setText("");
      } catch (validationError) {
        error.textContent = validationError.message;
        selectorEditor.setInvalid(true);
      }
    };
    let refreshTimer = null;
    let selectorSignature = selectorEditor.scopeOptionsSignature;
    const options = new PanelRefresh(this.element, () => {
      const loading = !lumine.packages.hasActivatedInitialPackages();
      const selectors = loading ? [] : this.getKnownScopeSelectors();
      const nextSignature = `${loading}:${selectors.join("\0")}`;
      if (nextSignature === selectorSignature) return;
      selectorSignature = nextSignature;
      selectorEditor.setValues(this.getScopePredefinedValues({ loading, selectors }), { loading });
    });
    const scheduleScopeOptionsRefresh = () => {
      if (refreshTimer != null) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        options.request();
      }, 100);
    };
    return new CompositeDisposable(
      selectorEditor.onDidCommit(commitInput),
      options,
      lumine.config.onDidChangeConfiguration(scheduleScopeOptionsRefresh),
      lumine.grammars.onDidAddGrammar(scheduleScopeOptionsRefresh),
      lumine.grammars.onDidUpdateGrammar(scheduleScopeOptionsRefresh),
      lumine.grammars.onDidRemoveGrammar(scheduleScopeOptionsRefresh),
      lumine.packages.onDidActivateInitialPackages(scheduleScopeOptionsRefresh),
      new Disposable(() => {
        if (refreshTimer != null) clearTimeout(refreshTimer);
      }),
      new Disposable(() => selectorEditor.destroy()),
    );
  }

  bindScopeOverrides() {
    const disposables = Array.from(this.element.querySelectorAll(".scope-override-toggle")).map(
      (toggle) => {
        const changed = () => {
          const keyPath = toggle.dataset.settingKey;
          const selector = scopeContext.get();
          const local = scopeContext.getTarget() === "window";
          if (toggle.disabled) return;
          // Committing an older edit refreshes the checkbox through Config's
          // observers, so retain the action the user requested first.
          const requestedOverride = toggle.checked;
          this.flushPendingChanges();
          if (requestedOverride) {
            const inspection = lumine.config.inspect(keyPath, { local, scopeSelector: selector });
            const value = inspection.editableInheritedValue;
            if (value === undefined) {
              toggle.checked = false;
              lumine.notifications.addWarning("No inherited setting value is available", {
                detail: `Setting: ${keyPath}`,
              });
              return;
            }
            this.setForSelector(keyPath, value, selector, local);
          } else {
            this.setForSelector(keyPath, undefined, selector, local);
          }
          this.updateSettingControls(keyPath);
        };
        toggle.addEventListener("change", changed);
        return new Disposable(() => toggle.removeEventListener("change", changed));
      },
    );
    return new CompositeDisposable(...disposables);
  }

  updateScopeOverrideControls(controlGroup, hasOverride) {
    if (!controlGroup) return;
    controlGroup.classList.toggle("scope-inherited", !hasOverride);
    const controls = controlGroup.querySelector(":scope > .controls");
    if (!controls) return;
    for (const input of controls.querySelectorAll("input, select, button:not(.setting-key)")) {
      input.disabled = !hasOverride;
      selectBoxForElement(input)?.setEnabled(hasOverride);
    }
    for (const editorElement of controls.querySelectorAll("lumine-text-editor")) {
      editorElement.getModel?.().setReadOnly?.(!hasOverride);
      editorElement.toggleAttribute("aria-disabled", !hasOverride);
      editorElement.classList.toggle("scope-inherited-control", !hasOverride);
      editorElement
        .closest(".editor-container")
        ?.classList.toggle("scope-inherited-editor-container", !hasOverride);
    }
  }

  bindInputFields() {
    const disposables = Array.from(this.element.querySelectorAll("input[id]")).map((input) => {
      let type = input.type;
      let name = type === "radio" ? input.name : input.id;

      this.observe(name, (value) => {
        if (type === "checkbox") {
          input.checked = value;
        } else if (type === "radio") {
          input.checked =
            value === this.parseValue(lumine.config.getSchema(name).type, input.value);
        } else {
          if (type === "color") {
            if (value && value.toHexString && value.toHexString()) {
              value = value.toHexString();
            }
          }

          input.value = value ?? "";
        }
      });

      const changeHandler = () => {
        let value = input.value;
        if (type === "checkbox") {
          value = input.checked;
        } else if (type === "radio") {
          value = this.parseValue(lumine.config.getSchema(name).type, value);
        } else {
          value = this.parseValue(type, value);
        }

        if (type === "color") {
          // Coalesce a single drag, preserving a pending edit to another key.
          if (this.pendingColorChange?.name !== name) this.flushPendingColorChange();
          else clearTimeout(this.colorDebounceTimeout);
          const selector = scopeContext.get();
          const local = scopeContext.getTarget() === "window";
          this.pendingColorChange = { name, value, selector, local };
          this.colorDebounceTimeout = setTimeout(() => this.flushPendingColorChange(), 100);
        } else {
          this.set(name, value);
        }
      };

      input.addEventListener("change", changeHandler);
      return new Disposable(() => input.removeEventListener("change", changeHandler));
    });

    return new CompositeDisposable(...disposables);
  }

  observe(name, callback) {
    let callbacks = this.settingObservers.get(name);
    if (!callbacks) {
      callbacks = new Set();
      this.settingObservers.set(name, callbacks);
      this.renderDisposables.add(
        lumine.config.onDidChangeConfiguration((event) => {
          if (!event.affectsConfiguration(name)) return;
          this.scopeUpdateStates?.delete(name);
          const state = this.getCurrentSettingState(name);
          this.updateSettingControls(name, state);
          this.updateOverrideMessage(name);
          for (const update of callbacks) update(state.value);
        }),
      );
    }
    // updateForScope delivers initial values after every control is bound.
    callbacks.add(callback);
  }

  isDefault(name) {
    return this.getCurrentSettingState(name).isDefault;
  }

  getDefault(name) {
    return this.getCurrentSettingState(name).defaultValue;
  }

  set(name, value) {
    return this.setForSelector(
      name,
      value,
      scopeContext.get(),
      scopeContext.getTarget() === "window",
    );
  }

  setForSelector(name, value, selector, local = false) {
    const options = { local, scopeSelector: selector || undefined };
    // unset without a selector clears this key in every language as well.
    if (value === undefined && (selector || local)) {
      lumine.config.unset(name, options);
      return true;
    }
    return lumine.config.set(name, value, options);
  }

  flushPendingChanges() {
    this.flushPendingColorChange();
    for (const pending of this.pendingEditorChanges.values()) pending.commit();
  }

  setEditorText(editor, text, options) {
    const wasUpdating = this.updatingEditor;
    this.updatingEditor = true;
    try {
      editor.setText(text, options);
    } finally {
      this.updatingEditor = wasUpdating;
    }
  }

  flushPendingColorChange() {
    clearTimeout(this.colorDebounceTimeout);
    this.colorDebounceTimeout = null;
    const change = this.pendingColorChange;
    this.pendingColorChange = null;
    if (change) this.setForSelector(change.name, change.value, change.selector, change.local);
  }

  setText(editor, name, type, value) {
    const stringValue = this.valueToString(value) ?? "";

    const current = readInput(editor, 1048576, "Setting value");
    if (current === null && !this.updatingScope) return;
    if (
      stringValue === current ||
      (!this.updatingScope &&
        !this.isDefault(name) &&
        lumine.config.valuesEqual(value, this.parseValue(type, current)))
    ) {
      return;
    }

    this.setEditorText(editor, stringValue, { bypassReadOnly: true });
    editor.moveToEndOfLine();
  }

  bindSelectFields() {
    const disposables = Array.from(
      this.element.querySelectorAll('[role="combobox"].form-control[id]'),
    ).map((element) => {
      const select = selectBoxForElement(element);
      if (!select) return new Disposable(() => {});
      const name = element.id;
      this.observe(name, (value) => {
        select.setValue(value);
        element.removeAttribute("title");
      });
      return new CompositeDisposable(
        select.onDidChange(({ value }) => this.set(name, value)),
        new Disposable(() => select.destroy()),
      );
    });

    return new CompositeDisposable(...disposables);
  }

  bindEditors() {
    const disposables = Array.from(
      this.element.querySelectorAll("lumine-text-editor:not(.predefined-values-editor-input)"),
    ).map((editorElement) => {
      let editor = editorElement.getModel();
      let name = editorElement.id;
      let type = editorElement.getAttribute("type");
      const subscriptions = new CompositeDisposable();

      this.observe(name, (value) => {
        this.setText(editor, name, type, value);
      });

      const commit = () => {
        const pending = this.pendingEditorChanges.get(editor);
        if (!pending) return;
        this.pendingEditorChanges.delete(editor);
        const { selector, local } = pending;
        let { value } = pending;
        if (value === undefined) {
          this.setText(editor, name, type, this.getSettingState(name).value);
          return;
        }
        const { minimum, maximum } = lumine.config.getSchema(name) ?? {};
        if (minimum != null && value < minimum) value = minimum;
        if (maximum != null && value > maximum) value = maximum;
        this.setForSelector(name, value, selector, local);
        this.setText(editor, name, type, this.getSettingState(name).value);
      };
      subscriptions.add(
        editor.onDidChange(() => {
          if (this.updatingScope || this.updatingEditor || editor.isReadOnly()) return;
          const text = readInput(editor, 1048576, "Setting value");
          if (text === null) {
            this.pendingEditorChanges.delete(editor);
            return;
          }
          const value = this.parseValue(type, text);
          this.pendingEditorChanges.set(editor, {
            value,
            selector: scopeContext.get(),
            local: scopeContext.getTarget() === "window",
            commit,
          });
        }),
        editor.onDidStopChanging(commit),
        new Disposable(() => this.pendingEditorChanges.delete(editor)),
      );

      return subscriptions;
    });

    return new CompositeDisposable(...disposables);
  }

  bindSettingKeys() {
    const disposables = new CompositeDisposable();
    for (const title of this.element.querySelectorAll(".setting-key")) {
      const keyPath = title.dataset.copyKey ?? title.closest(".control-group").dataset.settingKey;
      const tooltip = document.createElement("span");
      const code = document.createElement("code");
      code.textContent = keyPath;
      tooltip.append("Click to copy ", code);
      const clickHandler = (event) => {
        // The rest of a group heading still toggles its section.
        event.stopPropagation();
        lumine.clipboard.write(keyPath);
        this.showCopiedFeedback(title);
      };
      title.addEventListener("click", clickHandler);
      disposables.add(
        new Disposable(() => title.removeEventListener("click", clickHandler)),
        lumine.tooltips.add(title, {
          item: tooltip,
          class: "settings-value-tooltip",
        }),
      );
    }
    return disposables;
  }

  showCopiedFeedback(title) {
    clearTimeout(this.copiedTimeout);
    if (this.copiedElement) {
      this.copiedElement.classList.remove("copied");
    }

    this.copiedElement = title;
    title.classList.add("copied");
    this.copiedTimeout = setTimeout(() => {
      title.classList.remove("copied");
      if (this.copiedElement === title) this.copiedElement = null;
    }, 1200);
  }

  bindTooltips() {
    const defaultValueDisposables = Array.from(
      this.element.querySelectorAll(
        'input[id], [role="combobox"].form-control[id], lumine-text-editor[id]',
      ),
    ).map((element) => {
      const name = element.type === "radio" ? element.name : element.id;
      const schema = lumine.config.getSchema(name);
      const defaultTitle = () => {
        let defaultValue = this.valueToString(this.getDefault(name));
        const option = schema?.enum?.find((item) => item?.value === defaultValue);
        if (option) defaultValue = option.description;
        if (!defaultValue) return null;
        if (scopeContext.get()) return `Inherited: ${defaultValue}`;
        return scopeContext.getTarget() === "window"
          ? `Global: ${defaultValue}`
          : `Default: ${defaultValue}`;
      };
      // SelectBox uses the selected item's label as a native title. Remove it
      // before Tooltip reads it so the setting's default-value title wins.
      element.removeAttribute("title");
      // Inherited editors pass pointer events through to their container.
      const target = element.closest(".editor-container") ?? element;
      return lumine.tooltips.add(target, {
        title: defaultTitle,
        html: false,
        class: "settings-value-tooltip",
        placement: target === element ? "auto left" : "auto top",
      });
    });

    const scopeResolutionDisposables = Array.from(
      this.element.querySelectorAll(".scope-has-toggle > [data-tooltip]"),
    ).map((element) =>
      lumine.tooltips.add(element, {
        title: element.dataset.tooltip,
      }),
    );

    return new CompositeDisposable(...defaultValueDisposables, ...scopeResolutionDisposables);
  }

  valueToString(value) {
    if (Array.isArray(value)) {
      if (value.length === 0) {
        return null;
      }
      return value.map((val) => val.toString().replace(/,/g, "\\,")).join(", ");
    } else if (value != null) {
      return value.toString();
    } else {
      return null;
    }
  }

  parseValue(type, value) {
    if (value === "" && (type === "number" || type === "integer")) return undefined;
    if (type === "number") {
      let floatValue = parseFloat(value);
      if (isNaN(floatValue)) {
        return value;
      } else {
        return floatValue;
      }
    } else if (type === "integer") {
      let intValue = parseInt(value);
      if (isNaN(intValue)) {
        return value;
      } else {
        return intValue;
      }
    } else if (type === "array") {
      let arrayValue = (value || "").split(",");
      arrayValue = arrayValue.reduce((values, val) => {
        const last = values.length - 1;
        if (last >= 0 && values[last].endsWith("\\")) {
          values[last] = values[last].replace(/\\$/, ",") + val;
        } else {
          values.push(val);
        }
        return values;
      }, []);
      return arrayValue.filter((val) => val).map((val) => val.trim());
    } else {
      return value;
    }
  }
};

/*
 * Space Pen Helpers
 */

// An array is editable when the comma-separated field can round-trip it:
// `valueToString` writes each item out with `toString`, and reading the field
// back produces strings that the schema's `items.type` coerces. Numbers survive
// that; booleans do not, since coercing the string "false" yields true.
let isEditableArray = function (array) {
  for (let item of array) {
    if (typeof item !== "string" && !Number.isFinite(item)) {
      return false;
    }
  }
  return true;
};

function sortSettings(namespace, settings) {
  // Settings render in the order they are declared in the schema. An explicit
  // `order` field, when present, still takes precedence (installed packages rely
  // on it); settings without one fall back to their schema definition order
  // rather than being alphabetized.
  const parent = lumine.config.getSchema(namespace);
  const positions = new Map(
    Object.keys(parent?.properties ?? {}).map((name, index) => [name, index]),
  );
  return Object.keys(settings ?? {})
    .map((name) => ({
      name,
      order: lumine.config.getSchema(`${namespace}.${name}`)?.order ?? Infinity,
      position: positions.get(name) ?? positions.size,
    }))
    .sort((a, b) => {
      if (a.order < b.order) return -1;
      if (a.order > b.order) return 1;
      return a.position - b.position;
    })
    .map(({ name }) => name);
}

function addOverrideWarning(name, element) {
  let div = document.createElement("div");
  div.classList.add("text-warning", "setting-override-warning");
  div.textContent = `This global setting has been overridden by a project-specific setting. Changing it will affect your global config file, but may not have any effect in this window.`;
  div.dataset.settingKey = name;

  element.appendChild(div);
  return div;
}

function elementForSetting(namespace, name, value, context) {
  const keyPath = `${namespace}.${name}`;
  const schema = lumine.config.getSchema(keyPath);
  if (schema?.hidden) return document.createDocumentFragment();
  const schemaType = schema?.type;
  const objectSetting =
    schemaType === "object" ||
    ((schemaType == null || schemaType === "any") &&
      !Array.isArray(value) &&
      value !== null &&
      typeof value === "object");
  if (objectSetting && Object.keys(value ?? {}).length === 0)
    return document.createDocumentFragment();
  if (Array.isArray(value) && !schema?.enum && !isEditableArray(value)) {
    return document.createDocumentFragment();
  }
  const hasProjectOverride = context.inspection.projectValue !== undefined;
  if (namespace === "core") {
    if (name === "themes") {
      return document.createDocumentFragment();
    } // Handled in the Themes panel
    if (name === "disabledPackages") {
      return document.createDocumentFragment();
    } // Handled in the Packages panel
    if (name === "customFileTypes") {
      return document.createDocumentFragment();
    }
    if (name === "uriHandlerRegistration") {
      return document.createDocumentFragment();
    } // Handled in the URI Handler panel
  }

  const controlGroup = document.createElement("div");
  controlGroup.classList.add("control-group");
  controlGroup.dataset.settingKey = keyPath;

  const controls = document.createElement("div");
  controls.classList.add("controls");
  controlGroup.appendChild(controls);

  let el = addOverrideWarning(keyPath, controlGroup);
  el.style.display = hasProjectOverride ? "block" : "none";

  if (!objectSetting) {
    controlGroup.classList.add("scope-has-toggle");
    controlGroup.style.setProperty("--scope-indent", `${(context.depth || 0) * 20}px`);
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.classList.add("input-checkbox", "scope-override-toggle");
    const resolution = scopeResolutionDetailsForKeyPath(keyPath);
    toggle.classList.add(`scope-resolution-${resolution.resolution}`);
    toggle.dataset.settingKey = keyPath;
    toggle.dataset.tooltip = resolution.tooltip;
    toggle.dataset.resolutionLabel = resolution.label;
    controlGroup.insertBefore(toggle, controls);

    if (!context.inspection.allowLocal) {
      const icon = document.createElement("span");
      icon.classList.add("setting-local-unavailable", "icon", "icon-circle-slash");
      icon.dataset.tooltip = "This setting can only be changed globally.";
      icon.setAttribute("role", "img");
      icon.setAttribute("aria-label", `${keyPath}. ${icon.dataset.tooltip}`);
      controlGroup.insertBefore(icon, controls);
    }
  }

  if (schema && schema.enum) {
    controls.appendChild(elementForOptions(namespace, name, value, { radio: schema.radio }));
  } else if (schema && schema.type === "color") {
    controls.appendChild(elementForColor(namespace, name, value));
  } else if (typeof value === "boolean" || schemaType === "boolean") {
    controls.appendChild(elementForCheckbox(namespace, name, value));
  } else if (Array.isArray(value) || schemaType === "array") {
    controls.appendChild(elementForArray(namespace, name, value));
  } else if (objectSetting) {
    controls.appendChild(elementForObject(namespace, name, value, context));
  } else {
    controls.appendChild(elementForEditor(namespace, name, value));
  }

  return controlGroup;
}

function settingTitleElement(keyPath, name, { group = false } = {}) {
  const title = document.createElement("button");
  title.type = "button";
  title.classList.add("setting-key");
  if (!group) title.classList.add("setting-title");
  title.textContent = getSettingTitle(keyPath, name);
  title.setAttribute("aria-label", `Copy setting key for ${title.textContent}`);
  return title;
}

function elementForOptions(namespace, name, value, { radio = false }) {
  let keyPath = `${namespace}.${name}`;
  let schema = lumine.config.getSchema(keyPath);
  let options = schema && schema.enum ? schema.enum : [];

  const fragment = document.createDocumentFragment();

  const label = document.createElement("div");
  label.classList.add("control-label");

  label.appendChild(settingTitleElement(keyPath, name));

  const descriptionDiv = document.createElement("div");
  descriptionDiv.classList.add("setting-description");
  descriptionDiv.innerHTML = getSettingDescription(keyPath);
  label.appendChild(descriptionDiv);

  fragment.appendChild(label);
  fragment.appendChild(enumOptions(options, { keyPath, radio }));

  return fragment;
}

function elementForCheckbox(namespace, name, value) {
  let keyPath = `${namespace}.${name}`;

  const div = document.createElement("div");
  div.classList.add("checkbox");

  const title = settingTitleElement(keyPath, name);
  const input = document.createElement("input");
  input.id = keyPath;
  input.type = "checkbox";
  input.classList.add("input-checkbox");
  input.checked = Boolean(value);
  input.setAttribute("aria-label", title.textContent);
  div.append(input, title);

  const descriptionDiv = document.createElement("div");
  descriptionDiv.classList.add("setting-description");
  descriptionDiv.innerHTML = getSettingDescription(keyPath);
  div.appendChild(descriptionDiv);

  return div;
}

function elementForColor(namespace, name, _value) {
  let keyPath = `${namespace}.${name}`;

  const div = document.createElement("div");
  div.classList.add("color");

  const title = settingTitleElement(keyPath, name);
  const input = document.createElement("input");
  input.id = keyPath;
  input.type = "color";
  input.setAttribute("aria-label", title.textContent);
  div.append(input, title);

  const descriptionDiv = document.createElement("div");
  descriptionDiv.classList.add("setting-description");
  descriptionDiv.innerHTML = getSettingDescription(keyPath);
  div.appendChild(descriptionDiv);

  return div;
}

function elementForEditor(namespace, name, value) {
  let keyPath = `${namespace}.${name}`;
  let type = typeof value === "number" ? "number" : "string";

  const fragment = document.createDocumentFragment();

  const label = document.createElement("div");
  label.classList.add("control-label");

  label.appendChild(settingTitleElement(keyPath, name));

  const descriptionDiv = document.createElement("div");
  descriptionDiv.classList.add("setting-description");
  descriptionDiv.innerHTML = getSettingDescription(keyPath);
  label.appendChild(descriptionDiv);
  fragment.appendChild(label);

  const controls = document.createElement("div");
  controls.classList.add("controls");

  const editorContainer = document.createElement("div");
  editorContainer.classList.add("editor-container");

  const editor = lumine.workspace.buildTextEditor({ mini: true });
  editor.element.id = keyPath;
  editor.element.setAttribute("type", type);
  editorContainer.appendChild(editor.element);
  controls.appendChild(editorContainer);
  fragment.appendChild(controls);

  return fragment;
}

function elementForArray(namespace, name, _value) {
  let keyPath = `${namespace}.${name}`;

  const fragment = document.createDocumentFragment();

  const label = document.createElement("div");
  label.classList.add("control-label");

  label.appendChild(settingTitleElement(keyPath, name));

  const descriptionDiv = document.createElement("div");
  descriptionDiv.classList.add("setting-description");
  descriptionDiv.innerHTML = getSettingDescription(keyPath);
  label.appendChild(descriptionDiv);
  fragment.appendChild(label);

  const controls = document.createElement("div");
  controls.classList.add("controls");

  const editorContainer = document.createElement("div");
  editorContainer.classList.add("editor-container");

  const editor = lumine.workspace.buildTextEditor({ mini: true });
  editor.element.id = keyPath;
  editor.element.setAttribute("type", "array");
  editorContainer.appendChild(editor.element);
  controls.appendChild(editorContainer);
  fragment.appendChild(controls);

  return fragment;
}

function elementForObject(namespace, name, value, context) {
  if (Object.keys(value ?? {}).length === 0) {
    return document.createDocumentFragment();
  } else {
    let keyPath = `${namespace}.${name}`;
    let schema = lumine.config.getSchema(keyPath);
    let isCollapsed = schema.collapsed === true;

    // A group such as editor.invisibles already has its own chapter.
    const inline = context.chapterTitle && context.chapterTitle.textContent === schema.title;
    const section = document.createElement("section");
    const button = settingTitleElement(keyPath, name, { group: true });
    if (inline) {
      button.dataset.copyKey = keyPath;
      context.chapterTitle.replaceChildren(button);
    } else {
      section.classList.add("sub-section");
      section.classList.toggle("collapsed", isCollapsed);
      const h3 = document.createElement("h3");
      h3.classList.add("sub-section-heading", "has-items");
      h3.appendChild(button);
      section.appendChild(h3);
    }

    const descriptionDiv = document.createElement("div");
    descriptionDiv.classList.add("setting-description");
    descriptionDiv.innerHTML = getSettingDescription(keyPath);
    section.appendChild(descriptionDiv);

    const div = document.createElement("div");
    div.classList.add(inline ? "chapter-properties" : "sub-section-body");
    for (const key of sortSettings(keyPath, value)) {
      const childName = `${name}.${key}`;
      const childKeyPath = `${namespace}.${childName}`;
      div.appendChild(
        elementForSetting(namespace, childName, value[key], {
          ...context,
          inspection: context.inspect(childKeyPath),
          chapterTitle: null,
          depth: inline ? 0 : (context.depth || 0) + 1,
        }),
      );
    }
    section.appendChild(div);

    return section;
  }
}

function enumOptions(options, { keyPath, radio }) {
  if (!radio) {
    return createSelectBox({
      id: keyPath,
      className: "form-control",
      ariaLabel: getSettingTitle(keyPath, keyPath.split(".").at(-1)),
      items: options.map(optionToSelect),
    }).element;
  }

  const container = document.createElement("fieldset");
  container.id = keyPath;
  container.classList.add("input-radio-group");
  for (const option of options) container.appendChild(optionToRadio(option, keyPath));
  return container;
}

function optionToRadio(option, keyPath) {
  const button = document.createElement("input");
  const label = document.createElement("label");
  label.classList.add("input-label");
  let value;
  let description;
  if (Object.hasOwn(option, "value")) {
    value = option.value;
    description = option.description;
  } else {
    value = option;
    description = option;
  }
  button.classList.add("input-radio");
  button.id = `${keyPath}[${value}]`;
  button.name = keyPath;
  button.type = "radio";
  button.value = value;
  label.appendChild(button);
  label.appendChild(document.createTextNode(description));
  return label;
}

function optionToSelect(option) {
  if (Object.hasOwn(option, "value")) {
    return { value: option.value, label: option.description };
  }
  return { value: option, label: option };
}
