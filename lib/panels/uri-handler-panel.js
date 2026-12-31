const { CompositeDisposable } = require("lumine");
const etch = require("@lumine-code/etch");
const { dom } = etch;
const { SelectBox } = require("../controls/select-box");

function isSupported() {
  return ["win32", "darwin"].includes(process.platform);
}

function isDefaultProtocolClient() {
  return lumine.application.isDefaultProtocolClient("lumine", process.execPath, [
    "--uri-handler",
    "--",
  ]);
}

function setAsDefaultProtocolClient() {
  // This Electron API is only available on Windows and macOS. There might be some
  // hacks to make it work on Linux; see https://github.com/electron/electron/issues/6440
  return (
    isSupported() &&
    lumine.application.setAsDefaultProtocolClient("lumine", process.execPath, [
      "--uri-handler",
      "--",
    ])
  );
}

module.exports = class UriHandlerPanel {
  constructor() {
    this.handleChange = this.handleChange.bind(this);
    this.handleBecomeProtocolClient = this.handleBecomeProtocolClient.bind(this);
    this.isDefaultProtocolClient = false;
    this.clientRevision = 0;
    // Seed from the registry rather than starting empty: the panel is built
    // lazily, on the first switch to it, so every URI handled before that point
    // is already in the history and would otherwise never be shown.
    this.uriHistory = lumine.uriHandlers.getRecentlyHandledURIs();
    etch.initialize(this);

    this.subscriptions = new CompositeDisposable();
    this.subscriptions.add(
      lumine.uriHandlers.onHistoryChange(() => {
        this.uriHistory = lumine.uriHandlers.getRecentlyHandledURIs();
        etch.update(this);
      }),
    );
    void this.refreshProtocolClientState();
  }

  destroy() {
    this.destroyed = true;
    this.subscriptions.dispose();
    return etch.destroy(this);
  }

  update() {}

  render() {
    const schema = lumine.config.getSchema("core.uriHandlerRegistration");

    return dom(
      "div",
      null,
      dom(
        "section",
        { className: "chapter" },
        dom("h1", { className: "panel-title icon icon-link" }, dom("span", null, "URI Handling")),
        dom(
          "form",
          { className: "general-panel section" },
          dom(
            "div",
            { className: "settings-panel" },
            dom(
              "div",
              { className: "section-container" },
              dom(
                "div",
                { className: "text icon icon-question" },
                "These settings determine how Lumine handles lumine:// URIs.",
              ),
              dom(
                "div",
                { className: "section-body" },
                dom(
                  "div",
                  { className: "control-group" },
                  dom(
                    "div",
                    { className: "controls" },
                    dom(
                      "label",
                      { className: "control-label" },
                      dom("div", { className: "setting-title" }, "URI Handler Registration"),
                      dom(
                        "div",
                        { className: "setting-description" },
                        this.renderRegistrationDescription(),
                      ),
                    ),
                    dom(
                      "button",
                      {
                        className: "btn btn-primary",
                        disabled: !isSupported() || this.isDefaultProtocolClient,
                        style: { display: "block" },
                        onClick: this.handleBecomeProtocolClient,
                      },
                      "Register as default lumine:// protocol handler",
                    ),
                  ),
                ),
                dom(
                  "div",
                  { className: "control-group" },
                  dom(
                    "div",
                    { className: "controls" },
                    dom(
                      "label",
                      { className: "control-label" },
                      dom("div", { className: "setting-title" }, "Default Registration"),
                      dom("div", { className: "setting-description" }, schema.description),
                    ),
                    dom(SelectBox, {
                      id: "core.uriHandlerRegistration",
                      className: "form-control",
                      ariaLabel: "Default registration",
                      onDidChange: this.handleChange,
                      value: lumine.config.get("core.uriHandlerRegistration"),
                      items: schema.enum.map(({ description, value }) => ({
                        value,
                        label: description,
                      })),
                    }),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
      dom(
        "section",
        { className: "chapter" },
        dom("h2", { className: "panel-title icon icon-history" }, dom("span", null, "Recent URIs")),
        dom(
          "div",
          { className: "section" },
          dom(
            "table",
            { className: "uri-history" },
            dom(
              "thead",
              null,
              dom("tr", null, dom("th", null, "URI"), dom("th", null, "Handled By")),
            ),
            dom("tbody", null, this.uriHistory.map(this.renderHistoryRow.bind(this))),
          ),
          !this.uriHistory.length
            ? dom("p", { className: "text-subtle" }, "No recent URIs.")
            : null,
        ),
      ),
    );
  }

  renderHistoryRow(item, _idx) {
    return dom(
      "tr",
      { key: item.id, className: "" },
      dom("td", null, item.uri),
      dom("td", null, item.handled ? this.renderItem(item) : dom("em", null, "not handled")),
    );
  }

  renderItem(item) {
    if (item.host === "core") {
      return dom("em", null, "core");
    } else {
      return dom(
        "a",
        { href: `lumine://config/packages/${item.host}`, onClick: this.handlePackageLinkClicked },
        item.host,
      );
    }
  }

  handlePackageLinkClicked(evt) {
    // Claim the click outright. Preventing the default alone leaves the window's
    // delegated link handler to run as well, which would route the same href
    // through the URI handler registry — adding a spurious unhandled row to the
    // very table the link sits in, on top of opening the package here.
    evt.preventDefault();
    evt.stopPropagation();
    lumine.workspace.open(evt.currentTarget.getAttribute("href"));
  }

  renderRegistrationDescription() {
    if (this.isDefaultProtocolClient) {
      return "Lumine is already the default handler for lumine:// URIs.";
    } else if (isSupported()) {
      return "Register Lumine as the default handler for lumine:// URIs.";
    } else {
      return "Registration as the default handler for lumine:// URIs is only supported on Windows and macOS.";
    }
  }

  handleChange({ value }) {
    lumine.config.set("core.uriHandlerRegistration", value);
  }

  async handleBecomeProtocolClient(evt) {
    evt.preventDefault();
    if (this.destroyed) return;
    const revision = ++this.clientRevision;
    const registered = await setAsDefaultProtocolClient();
    if (this.destroyed || revision !== this.clientRevision) return;
    if (registered) {
      await this.refreshProtocolClientState();
    } else {
      lumine.notifications.addError("Could not become default protocol client");
    }
  }

  async refreshProtocolClientState() {
    if (this.destroyed) return;
    const revision = ++this.clientRevision;
    const current = isSupported() && (await isDefaultProtocolClient());
    if (
      this.destroyed ||
      revision !== this.clientRevision ||
      this.isDefaultProtocolClient === current
    )
      return;
    this.isDefaultProtocolClient = current;
    await etch.update(this);
  }
};
