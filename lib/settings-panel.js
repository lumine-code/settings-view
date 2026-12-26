const readInput = require("./read-input");
const { CompositeDisposable, Disposable } = require("lumine");
const _ = require("@lumine-code/underscore-plus");
const CollapsibleSectionPanel = require("./collapsible-section-panel");
const PredefinedValuesEditor = require("./predefined-values-editor");
const { createSelectBox, forElement: selectBoxForElement } = require("./select-box");
const { getSettingDescription } = require("./rich-description");
const { getSettingTitle } = require("./rich-title");
const { scopeResolutionDetailsForKeyPath } = require("./scope-resolution");
const scopeContext = require("./scope-context");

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
        this.bindTargetCheckbox(),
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
    const targetCheckbox = this.element.querySelector(".settings-target-checkbox");
    if (targetCheckbox) targetCheckbox.checked = local;
    const selectorEditorElement = this.element.querySelector(".settings-scope-editor");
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
    const scopeError = this.element.querySelector(".settings-scope-error");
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
      isDefault:
        selector || local
          ? !inspection.hasOverride
          : !inspection.hasOverride || _.isEqual(defaultValue, inspection.overrideValue),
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
      const showToggle = Boolean(selector) || local;
      const indicator = group.querySelector(":scope > .scope-resolution-indicator");
      toggle.hidden = !showToggle;
      indicator.hidden = showToggle;
      toggle.checked = state.inspection.hasOverride;
      toggle.disabled = !state.allowEditing;
      toggle.setAttribute(
        "aria-label",
        `Override ${name}${selector ? ` in ${selector}` : ""}${local ? " in this window" : ""}. ${toggle.dataset.resolutionLabel}.`,
      );
      this.updateScopeOverrideControls(
        group,
        (!showToggle || state.inspection.hasOverride) && state.allowEditing,
      );
    }
    const localUnavailable = group.querySelector(":scope > .setting-local-unavailable");
    if (localUnavailable) localUnavailable.hidden = state.allowEditing;
    const localOverride = group.querySelector(":scope > .setting-local-override");
    if (localOverride) localOverride.hidden = local || !state.inspection.hasLocalOverride;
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
    if (_.isEmpty(settings)) {
      return document.createDocumentFragment();
    }

    let { title } = this.options;
    const includeTitle = this.options.includeTitle != null ? this.options.includeTitle : true;
    if (includeTitle) {
      if (title == null) {
        title = `${_.titleize(_.uncamelcase(namespace))} Settings`;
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

    const heading = document.createElement("div");
    heading.classList.add("block", "section-heading", "icon", `icon-${icon}`);
    heading.textContent = title;
    const headingRow = document.createElement("div");
    headingRow.classList.add("settings-heading-row");
    headingRow.appendChild(heading);
    headingRow.appendChild(this.scopeSelectorElement());
    container.appendChild(headingRow);

    const body = document.createElement("div");
    body.classList.add("section-body");
    const selector = scopeContext.get();
    const local = scopeContext.getTarget() === "window";
    const inspect = (key) => this.getCurrentSettingState(key).inspection;
    for (const name of sortedSettings) {
      const keyPath = `${namespace}.${name}`;
      const inspection = inspect(keyPath);
      body.appendChild(
        elementForSetting(namespace, name, settings[name], {
          selector,
          local,
          inspection,
          inspect,
        }),
      );
    }
    container.appendChild(body);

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

  scopeSelectorElement() {
    const wrapper = document.createElement("div");
    wrapper.classList.add("settings-scope-control");
    wrapper.appendChild(this.targetCheckboxElement());
    const current = scopeContext.get();
    const loading = !lumine.packages.hasActivatedInitialPackages();
    const selectors = loading ? [] : this.getKnownScopeSelectors();
    const selectorEditor = new PredefinedValuesEditor({
      text: current || "",
      placeholderText: "Default (*) or enter a selector",
      values: this.getScopePredefinedValues({ loading, selectors }),
      loading,
      loadingText: "Loading scopes…",
      ariaLabel: "Scope selector",
      buttonLabel: "Choose a recognized scope",
    });
    selectorEditor.scopeOptionsSignature = `${loading}:${selectors.join("\0")}`;
    selectorEditor.element.classList.add("settings-scope-editor");
    wrapper.appendChild(selectorEditor.element);

    const error = document.createElement("div");
    error.classList.add("text-error", "settings-scope-error");
    wrapper.appendChild(error);

    return wrapper;
  }

  targetCheckboxElement() {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.classList.add("input-checkbox", "settings-target-checkbox");
    checkbox.checked = scopeContext.getTarget() === "window";
    checkbox.setAttribute("aria-label", "This window only; unchecked uses global settings.");
    return checkbox;
  }

  bindTargetCheckbox() {
    const checkbox = this.element.querySelector(".settings-target-checkbox");
    if (!checkbox) return new Disposable(() => {});
    const changed = () => scopeContext.setTarget(checkbox.checked ? "window" : "global");
    checkbox.addEventListener("change", changed);
    return new CompositeDisposable(
      new Disposable(() => checkbox.removeEventListener("change", changed)),
      lumine.tooltips.add(checkbox, {
        title:
          "Checked: only this window, until reload or close. Unchecked: global settings shared by all windows.",
        trigger: "hover focus",
      }),
    );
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
    const refreshScopeOptions = () => {
      refreshTimer = null;
      const loading = !lumine.packages.hasActivatedInitialPackages();
      const selectors = loading ? [] : this.getKnownScopeSelectors();
      const nextSignature = `${loading}:${selectors.join("\0")}`;
      if (nextSignature === selectorSignature) return;
      selectorSignature = nextSignature;
      selectorEditor.setValues(this.getScopePredefinedValues({ loading, selectors }), { loading });
    };
    const scheduleScopeOptionsRefresh = () => {
      if (refreshTimer != null) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(refreshScopeOptions, 100);
    };
    return new CompositeDisposable(
      selectorEditor.onDidCommit(commitInput),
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
          if ((!selector && !local) || !this.getSettingState(keyPath).allowEditing) return;
          // Committing an older edit refreshes the checkbox through Config's
          // observers, so retain the action the user requested first.
          const requestedOverride = toggle.checked;
          this.flushPendingChanges();
          const controlGroup = toggle.closest(".control-group");
          const inspection = lumine.config.inspect(keyPath, { local, scopeSelector: selector });
          if (requestedOverride) {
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
            lumine.config.unset(keyPath, { local, scopeSelector: selector || undefined });
          }
          const hasOverride = lumine.config.inspect(keyPath, {
            local,
            scopeSelector: selector,
          }).hasOverride;
          toggle.checked = hasOverride;
          this.updateScopeOverrideControls(controlGroup, hasOverride);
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
    for (const input of controls.querySelectorAll("input, select, button")) {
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
          // This is debounced since the color wheel fires lots of events
          // as you are dragging it around
          this.flushPendingColorChange();
          const selector = scopeContext.get();
          const local = scopeContext.getTarget() === "window";
          this.pendingColorChange = () => this.setForSelector(name, value, selector, local);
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
    if (change) change();
  }

  setText(editor, name, type, value) {
    let stringValue;
    if (this.isDefault(name)) {
      stringValue = "";
    } else {
      stringValue = this.valueToString(value) || "";
    }

    const current = readInput(editor, 1048576, "Setting value");
    if (current === null && !this.updatingScope) return;
    if (
      stringValue === current ||
      (!this.updatingScope && _.isEqual(value, this.parseValue(type, current)))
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

      const focusHandler = () => {
        if (editor.isReadOnly()) return;
        if (this.isDefault(name) && readInput(editor, 1048576, "Setting value") !== null) {
          this.setEditorText(editor, this.valueToString(this.getDefault(name)) || "");
        }
      };
      editorElement.addEventListener("focus", focusHandler);
      subscriptions.add(
        new Disposable(() => editorElement.removeEventListener("focus", focusHandler)),
      );

      const blurHandler = () => {
        if (editor.isReadOnly()) return;
        if (this.isDefault(name) && readInput(editor, 1048576, "Setting value") !== null) {
          this.setEditorText(editor, "");
        }
      };
      editorElement.addEventListener("blur", blurHandler);
      subscriptions.add(
        new Disposable(() => editorElement.removeEventListener("blur", blurHandler)),
      );

      this.observe(name, (value) => {
        const defaultValue = this.defaultValueToString(this.getDefault(name));
        editor.setPlaceholderText(defaultValue == null ? "" : `Default: ${defaultValue}`);
        this.setText(editor, name, type, value);
      });

      const commit = () => {
        const pending = this.pendingEditorChanges.get(editor);
        if (!pending) return;
        this.pendingEditorChanges.delete(editor);
        const { selector, local } = pending;
        let { value } = pending;
        const { minimum, maximum } = lumine.config.getSchema(name);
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

  // Clicking the greyed key path beside a setting copies it. The listener sits on
  // each span rather than on the panel so that `stopPropagation` beats the
  // collapse handler `CollapsibleSectionPanel` binds on `this.element`: an object
  // group renders its key inside the `.has-items` heading, and a bare click there
  // would fold the group away. `preventDefault` is for the checkbox and colour
  // forms, where the key sits inside the `<label>` and a click would otherwise
  // toggle the setting or open the colour picker.
  bindSettingKeys() {
    const disposables = Array.from(this.element.querySelectorAll(".setting-key")).map((keySpan) => {
      const clickHandler = (event) => {
        event.preventDefault();
        event.stopPropagation();
        lumine.clipboard.write(keySpan.textContent);
        this.showCopiedFeedback(keySpan);
      };

      keySpan.addEventListener("click", clickHandler);
      return new Disposable(() => keySpan.removeEventListener("click", clickHandler));
    });

    return new CompositeDisposable(...disposables);
  }

  showCopiedFeedback(keySpan) {
    clearTimeout(this.copiedTimeout);
    if (this.copiedElement) {
      this.copiedElement.classList.remove("copied");
    }

    this.copiedElement = keySpan;
    keySpan.classList.add("copied");
    this.copiedTimeout = setTimeout(() => {
      keySpan.classList.remove("copied");
      if (this.copiedElement === keySpan) this.copiedElement = null;
    }, 1200);
  }

  bindTooltips() {
    const defaultValueDisposables = Array.from(
      this.element.querySelectorAll(
        'input[id], [role="combobox"].form-control[id], lumine-text-editor[id]',
      ),
    ).map((element) => {
      const schema = lumine.config.getSchema(element.id);
      const defaultTitle = () => {
        let defaultValue = this.defaultValueToString(this.getDefault(element.id));
        if (schema?.enum && _.findWhere(schema.enum, { value: defaultValue })) {
          defaultValue = _.findWhere(schema.enum, { value: defaultValue }).description;
        }
        return defaultValue == null ? null : `Default: ${defaultValue}`;
      };
      // SelectBox uses the selected item's label as a native title. Remove it
      // before Tooltip reads it so the setting's default-value title wins.
      element.removeAttribute("title");
      return lumine.tooltips.add(element, {
        title: defaultTitle,
        delay: { show: 100 },
        placement: "auto left",
      });
    });

    const scopeResolutionDisposables = Array.from(
      this.element.querySelectorAll(
        ".scope-override-toggle[data-tooltip], .scope-resolution-indicator[data-tooltip]",
      ),
    ).map((element) =>
      lumine.tooltips.add(element, {
        title: element.dataset.tooltip,
        trigger: "hover focus",
      }),
    );

    return new CompositeDisposable(...defaultValueDisposables, ...scopeResolutionDisposables);
  }

  defaultValueToString(value) {
    return Array.isArray(value) && value.length === 0 ? "" : this.valueToString(value);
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
    if (value === "") {
      return undefined;
    } else if (type === "number") {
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
    if (!_.isString(item) && !Number.isFinite(item)) {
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
  const definitionOrder = parent && parent.properties ? Object.keys(parent.properties) : [];
  return _.chain(settings)
    .keys()
    .sortBy((name) => {
      const index = definitionOrder.indexOf(name);
      return index === -1 ? definitionOrder.length : index;
    })
    .sortBy((name) => {
      const schema = lumine.config.getSchema(`${namespace}.${name}`);
      return schema && schema.order != null ? schema.order : Infinity;
    })
    .value();
}

function getWithProjectOverride(name) {
  // Checking `lumine.config.projectSettings` lets us skip value coercion and
  // find out whether a given value is defined.
  return _.get(lumine.config.projectSettings, name.split("."));
}

function settingHasProjectOverride(name) {
  return typeof getWithProjectOverride(name) !== "undefined";
}

function addOverrideWarning(name, element) {
  let div = document.createElement("div");
  div.classList.add("text-warning", "setting-override-warning");
  div.textContent = `This global setting has been overridden by a project-specific setting. Changing it will affect your global config file, but may not have any effect in this window.`;
  div.dataset.settingKey = name;

  element.appendChild(div);
  return div;
}

function elementForSetting(namespace, name, value, context = {}) {
  const keyPath = `${namespace}.${name}`;
  const schema = lumine.config.getSchema(keyPath);
  if (schema?.hidden) return document.createDocumentFragment();
  const schemaType = schema?.type;
  const objectSetting =
    schemaType === "object" ||
    ((schemaType == null || schemaType === "any") && !Array.isArray(value) && _.isObject(value));
  if (objectSetting && _.keys(value).length === 0) return document.createDocumentFragment();
  let hasProjectOverride = context.inspection
    ? context.inspection.projectValue !== undefined
    : settingHasProjectOverride(keyPath);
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
  const localUnavailable = document.createElement("div");
  localUnavailable.classList.add("text-subtle", "setting-local-unavailable");
  localUnavailable.textContent = "This setting can only be changed globally.";
  localUnavailable.hidden = !context.local || context.inspection.allowLocal;
  controlGroup.appendChild(localUnavailable);
  const localOverride = document.createElement("div");
  localOverride.classList.add("text-info", "setting-local-override");
  localOverride.textContent =
    "This window has a local override. Changing this global value removes it in this window.";
  localOverride.hidden = context.local || !context.inspection.hasLocalOverride;
  controlGroup.appendChild(localOverride);

  const scopedLeaf = !objectSetting;
  if (scopedLeaf) {
    controlGroup.classList.add("scope-has-toggle");
    controlGroup.style.setProperty("--scope-indent", `${(context.depth || 0) * 20}px`);
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.classList.add("input-checkbox", "scope-override-toggle");
    const resolution = scopeResolutionDetailsForKeyPath(keyPath);
    const indicator = document.createElement("span");
    indicator.classList.add(
      "scope-resolution-indicator",
      `scope-resolution-${resolution.resolution}`,
    );
    indicator.dataset.settingKey = keyPath;
    indicator.dataset.tooltip = resolution.tooltip;
    indicator.hidden = Boolean(context.selector) || context.local;
    indicator.setAttribute("role", "img");
    indicator.setAttribute("aria-label", resolution.tooltip);
    controlGroup.insertBefore(indicator, controls);

    toggle.classList.add(`scope-resolution-${resolution.resolution}`);
    toggle.dataset.settingKey = keyPath;
    toggle.dataset.tooltip = resolution.tooltip;
    toggle.dataset.resolutionLabel = resolution.label;
    toggle.hidden = !context.selector && !context.local;
    toggle.checked = context.inspection?.hasOverride || false;
    toggle.setAttribute(
      "aria-label",
      context.selector
        ? `Override ${keyPath} in ${context.selector}. ${resolution.label}.`
        : `Override ${keyPath}. ${resolution.label}.`,
    );
    controlGroup.insertBefore(toggle, controls);
    if ((context.selector || context.local) && !context.inspection.hasOverride) {
      controlGroup.classList.add("scope-inherited");
    }
  }

  if (schema && schema.enum) {
    controls.appendChild(elementForOptions(namespace, name, value, { radio: schema.radio }));
  } else if (schema && schema.type === "color") {
    controls.appendChild(elementForColor(namespace, name, value));
  } else if (_.isBoolean(value) || (schema && schema.type === "boolean")) {
    controls.appendChild(elementForCheckbox(namespace, name, value));
  } else if (_.isArray(value) || (schema && schema.type === "array")) {
    if (isEditableArray(value)) {
      controls.appendChild(elementForArray(namespace, name, value));
    }
  } else if (objectSetting) {
    controls.appendChild(elementForObject(namespace, name, value, context));
  } else {
    controls.appendChild(elementForEditor(namespace, name, value));
  }

  if (
    scopedLeaf &&
    (((context.selector || context.local) && !context.inspection.hasOverride) ||
      (context.local && !context.inspection.allowLocal))
  ) {
    for (const input of controls.querySelectorAll("input, select, button")) {
      input.disabled = true;
      selectBoxForElement(input)?.setEnabled(false);
    }
    for (const editorElement of controls.querySelectorAll("lumine-text-editor")) {
      editorElement.getModel?.().setReadOnly?.(true);
      editorElement.setAttribute("aria-disabled", "true");
      editorElement.classList.add("scope-inherited-control");
      editorElement.closest(".editor-container")?.classList.add("scope-inherited-editor-container");
    }
  }

  return controlGroup;
}

function settingKeyElement(keyPath) {
  const keySpan = document.createElement("span");
  keySpan.classList.add("setting-key");
  keySpan.textContent = keyPath;
  keySpan.title = "Click to copy";
  return keySpan;
}

function settingTitleElement(keyPath, name) {
  const titleDiv = document.createElement("div");
  titleDiv.classList.add("setting-title");
  titleDiv.textContent = getSettingTitle(keyPath, name);
  titleDiv.appendChild(settingKeyElement(keyPath));
  return titleDiv;
}

function elementForOptions(namespace, name, value, { radio = false }) {
  let keyPath = `${namespace}.${name}`;
  let schema = lumine.config.getSchema(keyPath);
  let options = schema && schema.enum ? schema.enum : [];

  const fragment = document.createDocumentFragment();

  const label = document.createElement("label");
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

  const label = document.createElement("label");
  label.for = keyPath;

  const input = document.createElement("input");
  input.id = keyPath;
  input.type = "checkbox";
  input.classList.add("input-checkbox");
  input.checked = Boolean(value);
  label.appendChild(input);

  label.appendChild(settingTitleElement(keyPath, name));
  div.appendChild(label);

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

  const label = document.createElement("label");
  label.for = keyPath;

  const input = document.createElement("input");
  input.id = keyPath;
  input.type = "color";
  label.appendChild(input);

  label.appendChild(settingTitleElement(keyPath, name));
  div.appendChild(label);

  const descriptionDiv = document.createElement("div");
  descriptionDiv.classList.add("setting-description");
  descriptionDiv.innerHTML = getSettingDescription(keyPath);
  div.appendChild(descriptionDiv);

  return div;
}

function elementForEditor(namespace, name, value) {
  let keyPath = `${namespace}.${name}`;
  let type = _.isNumber(value) ? "number" : "string";

  const fragment = document.createDocumentFragment();

  const label = document.createElement("label");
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

  const label = document.createElement("label");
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
  if (_.keys(value).length === 0) {
    return document.createDocumentFragment();
  } else {
    let keyPath = `${namespace}.${name}`;
    let schema = lumine.config.getSchema(keyPath);
    let isCollapsed = schema.collapsed === true;

    const section = document.createElement("section");
    section.classList.add("sub-section");
    if (isCollapsed) {
      section.classList.add("collapsed");
    }

    const h3 = document.createElement("h3");
    h3.classList.add("sub-section-heading", "has-items");
    h3.textContent = getSettingTitle(keyPath, name);
    h3.appendChild(settingKeyElement(keyPath));
    section.appendChild(h3);

    const descriptionDiv = document.createElement("div");
    descriptionDiv.classList.add("setting-description");
    descriptionDiv.innerHTML = getSettingDescription(keyPath);
    section.appendChild(descriptionDiv);

    const div = document.createElement("div");
    div.classList.add("sub-section-body");
    for (const key of sortSettings(keyPath, value)) {
      const childName = `${name}.${key}`;
      const childKeyPath = `${namespace}.${childName}`;
      div.appendChild(
        elementForSetting(namespace, childName, value[key], {
          ...context,
          inspection: context.inspect(childKeyPath),
          depth: (context.depth || 0) + 1,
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
