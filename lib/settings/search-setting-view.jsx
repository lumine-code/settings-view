/** @jsx etch.dom */
const etch = require("@lumine-code/etch");
const { formatPackageName, Disposable, CompositeDisposable } = require("lumine");
const { getSettingDescription } = require("../controls/rich-description");
const { destination } = require("../navigation");
const { getSettingTitle } = require("../controls/rich-title");

module.exports = class SearchSettingView {
  constructor(setting, settingsView, query = "") {
    this.settingsView = settingsView;
    this.setting = setting;
    this.destination = destination(setting.path);
    this.query = query;
    this.disposables = new CompositeDisposable();

    etch.initialize(this);
    this.handleButtonEvents();
  }

  render() {
    const pathSegments = this.setting.path.split(".");
    const settingName = pathSegments[pathSegments.length - 1];
    const title = getSettingTitle(this.setting.path, settingName);
    const namespace = pathSegments[0];
    const namespaceLabel = this.getNamespaceLabel(namespace);
    const icon = this.getIcon();
    const description = getSettingDescription(this.setting.path);
    // Recently-opened entries reuse this card but were never scored, so there is
    // no rank to report for them.
    const metadata =
      this.setting.rank && lumine.config.get("settings-view.searchSettingsMetadata")
        ? `${this.setting.rank.totalScore.toFixed(2)} search score`
        : "";

    return (
      <div className="search-result" role="listitem">
        <a ref="settingLink" className="search-result-link" href={this.getDestinationURI()}>
          <span className="search-result-heading">
            <span className="search-result-title">{this.highlightText(title)}</span>
            <span className="search-package-name">
              <span className={icon} />
              {namespaceLabel}
            </span>
          </span>
          <span className="search-id">
            {this.highlightText(this.setting.path)}
            {metadata ? ` · ${metadata}` : ""}
          </span>
        </a>
        {description ? <span className="search-description" innerHTML={description} /> : null}
      </div>
    );
  }

  update() {}

  destroy() {
    this.disposables.dispose();
    return etch.destroy(this);
  }

  getNamespaceLabel(namespace) {
    const { panel } = this.destination;
    return panel?.label ?? panel?.id ?? formatPackageName(namespace);
  }

  getDestinationURI() {
    return this.destination.uri;
  }

  highlightText(text) {
    if (!text || !this.query) return text || "";
    const terms = this.query
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    if (terms.length === 0) return text;

    const expression = new RegExp(`(${terms.map(this.escapeRegExp).join("|")})`, "ig");
    return text.split(expression).map((part, index) => {
      const matched = terms.some((term) => term.toLowerCase() === part.toLowerCase());
      return matched ? <mark key={index}>{part}</mark> : part;
    });
  }

  escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  getIcon() {
    return "icon icon-" + (this.destination.panel?.icon ?? "package") + " search-result-icon";
  }

  handleButtonEvents() {
    const settingsClickHandler = (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.settingsView && typeof this.settingsView.openSetting === "function") {
        this.settingsView.openSetting(this.setting.path);
      } else {
        lumine.workspace.open(this.getDestinationURI());
      }
    };

    this.refs.settingLink.addEventListener("click", settingsClickHandler);
    this.disposables.add(
      new Disposable(() => {
        this.refs.settingLink.removeEventListener("click", settingsClickHandler);
      }),
    );
  }
};
