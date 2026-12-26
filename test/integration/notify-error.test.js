const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const notifyPackageError = require("../../lib/notify-error");

describe("package error notifications", () => {
  beforeEach((t) => t.mock.method(lumine.notifications, "addError", () => {}));

  it("keeps an authored heading and collapses the literal command diagnostics", () => {
    const diagnostic = String.raw`Cannot read C:\data\[project]\_cache_\package.json`;
    const error = {
      message: diagnostic,
      stderr: "<b>literal stderr</b>",
      stack: `${diagnostic}\n    at package installation`,
    };
    notifyPackageError(null, error, "Unable to update **tree-view**");
    assert.deepEqual(
      lumine.notifications.addError.mock.calls.map((call) => call.arguments),
      [
        [
          "Unable to update **tree-view**",
          {
            detail: `${error.message}\n\n${error.stderr}\n\n${error.stack}`,
            detailCollapsed: true,
            dismissable: true,
          },
        ],
      ],
    );
  });

  it("uses a concise default when only an error is available", () => {
    notifyPackageError(null, { message: "ENOENT", stderr: "ENOENT" });
    assert.deepEqual(
      lumine.notifications.addError.mock.calls.map((call) => call.arguments),
      [["The package operation failed.", { detail: "ENOENT", dismissable: true }]],
    );
  });

  it("shows a short error and puts its stack behind the stack trace control", () => {
    const error = new Error("The selected tag is unavailable.");
    notifyPackageError(null, error, "Unable to install the package.");
    assert.deepEqual(
      lumine.notifications.addError.mock.calls.map((call) => call.arguments),
      [
        [
          "Unable to install the package.",
          { detail: error.message, stack: error.stack, dismissable: true },
        ],
      ],
    );
  });

  it("can report a failure without diagnostics", () => {
    notifyPackageError(null, null, "Unable to load the package catalog.");
    assert.deepEqual(
      lumine.notifications.addError.mock.calls.map((call) => call.arguments),
      [["Unable to load the package catalog.", { dismissable: true }]],
    );
  });
});
