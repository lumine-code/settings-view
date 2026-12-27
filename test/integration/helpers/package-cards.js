const { beforeEach, afterEach } = require("node:test");
const PackageCard = require("../../../lib/packages/package-card");
const PackageManager = require("../../../lib/catalog/package-manager");
const SettingsView = require("../../../lib/settings-view");

function mockPackageStatus({ mock }, { installed, disabled, hasSettings }) {
  mock.method(PackageCard.prototype, "isInstalled", () => installed);
  mock.method(PackageCard.prototype, "isDisabled", () => disabled);
  mock.method(PackageCard.prototype, "hasSettings", () => hasSettings);
}

function usePackageCards() {
  const cards = [];
  const fixture = {
    create(pack, { settingsView = new SettingsView(), ...options } = {}) {
      const card = new PackageCard(pack, settingsView, fixture.manager, options);
      cards.push(card);
      return card;
    },
  };
  beforeEach(() => {
    fixture.manager = new PackageManager();
  });
  afterEach(async () => {
    for (const card of cards.splice(0)) {
      if (!card.destroyed) await card.destroy();
      if (!card.settingsView.destroyed) await card.settingsView.destroy();
    }
  });
  return fixture;
}
function isDisplayed(element) {
  return !!element && (element.offsetWidth !== 0 || element.offsetHeight !== 0);
}

module.exports = { usePackageCards, mockPackageStatus, isDisplayed };
