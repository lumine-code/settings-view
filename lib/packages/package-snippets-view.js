const path = require("path");
const etch = require("@lumine-code/etch");
const { dom } = etch;
const { CompositeDisposable, Disposable } = require("lumine");

// View to display the snippets that a package has registered.
module.exports = class PackageSnippetsView {
  constructor(pack, snippetsProvider) {
    this.pack = pack;
    this.namespace = this.pack.name;
    this.packagePath = path.join(pack.path, path.sep);
    etch.initialize(this);
    this.snippetsSource = null;
    const body = this.refs.snippets;
    const handleClick = (event) => this.handleSnippetClick(event);
    body.addEventListener("click", handleClick, true);
    this.disposables = new CompositeDisposable(
      new Disposable(() => {
        body.removeEventListener("click", handleClick, true);
        this.tooltip?.registration.dispose();
        this.tooltip = null;
      }),
    );
    this.renderSnippets([]);

    const packagesWithSnippetsDisabled =
      lumine.config.get("core.packagesWithSnippetsDisabled") || [];
    this.refs.snippetToggle.checked = !packagesWithSnippetsDisabled.includes(this.namespace);

    const changeHandler = (event) => {
      event.stopPropagation();
      const value = this.refs.snippetToggle.checked;
      if (value) {
        lumine.config.removeAtKeyPath("core.packagesWithSnippetsDisabled", this.namespace);
      } else {
        lumine.config.pushAtKeyPath("core.packagesWithSnippetsDisabled", this.namespace);
      }
      this.updateSnippetsView();
    };

    this.refs.snippetToggle.addEventListener("change", changeHandler);
    this.disposables.add(
      new Disposable(() => {
        this.refs.snippetToggle.removeEventListener("change", changeHandler);
      }),
    );

    const observation = snippetsProvider?.observe?.((service) => this.observeSnippets(service));
    if (observation) this.disposables.add(observation);
  }

  destroy() {
    if (this.disposables.disposed) return this.destruction;
    const source = this.snippetsSource;
    this.snippetsSource = null;
    source?.readiness?.dispose();
    this.disposables.dispose();
    return (this.destruction = etch.destroy(this));
  }

  update() {}

  render() {
    return dom(
      "section",
      { className: "section" },
      dom("div", { className: "section-heading icon icon-code" }, "Snippets"),
      dom(
        "div",
        { className: "checkbox" },
        dom(
          "label",
          { for: "toggleSnippets" },
          dom("input", {
            id: "toggleSnippets",
            className: "input-checkbox",
            type: "checkbox",
            ref: "snippetToggle",
          }),
          dom("div", { className: "setting-title" }, "Enable"),
        ),
        dom(
          "div",
          { className: "setting-description", ref: "snippetSettingDescription" },
          dom(
            "p",
            null,
            "Disable this if you want to prevent this package’s snippets from appearing as suggestions or if you want to customize them in your snippets file.",
          ),
          dom(
            "p",
            null,
            "To ",
            dom("strong", null, "disable"),
            " most snippets and ",
            dom("strong", null, "enable"),
            " just a few, use the ",
            dom("kbd", null, "Copy"),
            " button on any snippet you want to enable, then paste the result into your own snippets file.",
          ),
          dom(
            "p",
            null,
            "To ",
            dom("strong", null, "enable"),
            " most snippets and ",
            dom("strong", null, "disable"),
            " just a few, use the ",
            dom("kbd", null, "Copy"),
            " button on any snippet you want to disable, paste the result into your own snippets file, and change the body to ",
            dom("code", null, "null"),
            ".",
          ),
        ),
      ),
      dom(
        "table",
        { className: "package-snippets-table table native-key-bindings text", tabIndex: -1 },
        dom(
          "thead",
          null,
          dom(
            "tr",
            null,
            dom("th", null, "Trigger"),
            dom("th", { ref: "headingCommand" }, "Command"),
            dom("th", null, "Name"),
            dom("th", null, "Scope"),
            dom("th", null, "Body"),
          ),
        ),
        dom("tbody", { ref: "snippets" }),
      ),
    );
  }

  getSnippetProperties(service) {
    // Prefixes such as "constructor" and "toString" are ordinary keys.
    const packageProperties = Object.create(null);
    for (const { name, properties } of service.getUnparsedSnippets()) {
      if (typeof name !== "string" || !name.startsWith(this.packagePath)) continue;
      const entries = properties.snippets ?? {};
      for (const key of Object.keys(entries)) {
        if (entries[key] != null) packageProperties[key] ??= entries[key];
      }
    }

    return Object.values(packageProperties).sort((snippet1, snippet2) => {
      const prefix1 = snippet1.prefix != null ? snippet1.prefix : "";
      const prefix2 = snippet2.prefix != null ? snippet2.prefix : "";
      return prefix1.localeCompare(prefix2);
    });
  }

  observeSnippets(service) {
    if (this.disposables.disposed || this.snippetsSource?.service === service) return;
    const previous = this.snippetsSource;
    const source = service ? { service, readiness: null } : null;
    this.snippetsSource = source;
    previous?.readiness?.dispose();
    this.renderSnippets([]);
    if (!source) return;

    // Keep inventory work out of service registration and the provider's load event.
    let refreshQueued = false;
    const refresh = () => {
      if (refreshQueued || this.snippetsSource !== source) return;
      refreshQueued = true;
      queueMicrotask(() => {
        if (this.snippetsSource !== source) return;
        source.readiness?.dispose();
        source.readiness = null;
        this.updateSnippetsView();
      });
    };

    try {
      if (!service.bundledSnippetsLoaded()) {
        const readiness = service.onDidLoadSnippets?.(refresh);
        if (this.snippetsSource !== source) {
          readiness?.dispose();
          return;
        }
        source.readiness = readiness;
      }
      if (service.bundledSnippetsLoaded()) refresh();
    } catch (error) {
      if (this.snippetsSource === source) this.notifySnippetError(error);
    }
  }

  updateSnippetsView() {
    if (this.disposables.disposed) return;
    const source = this.snippetsSource;
    const service = source?.service;
    let snippets = [];
    try {
      if (service?.bundledSnippetsLoaded()) snippets = this.getSnippetProperties(service);
    } catch (error) {
      if (this.snippetsSource === source) this.notifySnippetError(error);
    }
    if (this.snippetsSource === source) this.renderSnippets(snippets);
  }

  notifySnippetError(error) {
    lumine.notifications.addError("Unable to load snippets", {
      detail: error.message,
      persistent: true,
    });
  }

  renderSnippets(snippets) {
    const packagesWithSnippetsDisabled =
      lumine.config.get("core.packagesWithSnippetsDisabled") || [];
    const snippetsDisabled = packagesWithSnippetsDisabled.includes(this.namespace);

    this.tooltip?.registration.dispose();
    this.tooltip = null;
    this.buttons = new WeakMap();
    const document = this.refs.snippets.ownerDocument;
    const rows = document.createDocumentFragment();

    const anyWithCommand = snippets.some((s) => "command" in s);

    this.refs.snippets.classList.toggle("text-subtle", snippetsDisabled);

    for (let { body, bodyText, command, name, packageName, prefix, selector } of snippets) {
      if (name == null) {
        name = "";
      }

      if (prefix == null) {
        prefix = "";
      }

      if (body == null) {
        body = bodyText || "";
      }

      if (selector == null) {
        selector = "";
      }

      let commandName = "";
      if (packageName && command) {
        commandName = `${packageName}:${command}`;
      }

      const row = document.createElement("tr");

      const prefixTd = document.createElement("td");
      prefixTd.classList.add("snippet-prefix");
      prefixTd.textContent = prefix;
      row.appendChild(prefixTd);

      const commandTd = document.createElement("td");
      commandTd.textContent = commandName;
      row.appendChild(commandTd);
      commandTd.style.display = anyWithCommand ? "" : "none";

      const nameTd = document.createElement("td");
      nameTd.textContent = name;
      row.appendChild(nameTd);

      const scopeTd = document.createElement("td");
      scopeTd.classList.add("snippet-scope-name");
      scopeTd.textContent = selector;
      row.appendChild(scopeTd);

      const bodyTd = document.createElement("td");
      bodyTd.classList.add("snippet-body");
      row.appendChild(bodyTd);

      rows.appendChild(row);
      this.createButtonsForSnippetRow(bodyTd, { body, prefix, scope: selector, name, command });
    }

    this.refs.snippets.replaceChildren(rows);
    this.element.style.display = snippets.length > 0 ? "" : "none";

    // The “Command” column should only be shown if at least one snippet is
    // mapped to a command name.
    this.refs.headingCommand.style.display = anyWithCommand ? "" : "none";
  }

  createButtonsForSnippetRow(td, snippet) {
    const document = td.ownerDocument;
    let buttonContainer = document.createElement("div");
    buttonContainer.classList.add("btn-group", "btn-group-xs");

    let viewButton = document.createElement("button");
    let copyButton = document.createElement("button");

    viewButton.setAttribute("type", "button");
    viewButton.textContent = "View";
    viewButton.classList.add("btn", "snippet-view-btn");

    copyButton.setAttribute("type", "button");
    copyButton.textContent = "Copy";
    copyButton.classList.add("btn", "snippet-copy-btn");

    this.buttons.set(viewButton, snippet);
    this.buttons.set(copyButton, snippet);

    buttonContainer.appendChild(viewButton);
    buttonContainer.appendChild(copyButton);

    td.appendChild(buttonContainer);
  }

  handleSnippetClick(event) {
    const button = event.target.closest?.("button");
    const snippet = this.buttons.get(button);
    if (!snippet) return;
    if (button.classList.contains("snippet-copy-btn")) {
      event.preventDefault();
      return this.writeSnippetToClipboard(snippet);
    }
    // The table captures the click before the target handles it. The native
    // tooltip therefore sees this very click, including keyboard activation.
    if (this.tooltip?.button === button) return;
    this.tooltip?.registration.dispose();
    const registration = lumine.tooltips.add(button, {
      title: snippet.body,
      html: false,
      trigger: "click",
      placement: "auto left",
      class: "snippet-body-tooltip",
    });
    this.tooltip = { button, registration };
  }

  writeSnippetToClipboard({ scope, body, name, prefix, command }) {
    const source = this.snippetsSource;
    const extension = path.extname(source.service.getUserSnippetsPath());
    if (source !== this.snippetsSource) return;
    const snippet = {
      ...(prefix ? { prefix } : {}),
      ...(command ? { command } : {}),
      body,
    };
    const properties = { [scope]: { [name]: snippet } };
    // Serializers preserve the literal template and escape every field. JSON
    // contributes a property fragment to the user's existing root object.
    const content =
      extension === ".cson"
        ? require("@lumine-code/season").stringify(properties)
        : JSON.stringify(properties, null, 2).slice(1, -1);
    lumine.clipboard.write(content);
  }
};
