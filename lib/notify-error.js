// Surfaces a package-operation failure as an editor notification instead of an
// in-panel message. In-panel error boxes were easy to miss behind a scrolled
// panel or a different tab; a notification is always visible. This preserves
// the failure message, stderr and stack, and the Windows "missing build tools"
// hint. Keep a short error visible and put command output behind the details
// disclosure. Callers can provide an authored Markdown title for the operation.
//
// Returns the error Notification so callers that re-run an operation can dismiss
// a stale one.
module.exports = function notifyPackageError(packageManager, error, fallbackMessage) {
  error = error || {};
  const message = fallbackMessage || "The package operation failed.";
  const options = { dismissable: true };
  const stderr = String(error.stderr ?? "");
  const reason = String(error.message || stderr);
  const stack = String(error.stack ?? "");
  const hasCommandOutput =
    (stderr && stderr !== reason) ||
    ((reason === stderr || reason === error.stdout) && reason.trim().includes("\n"));
  if (hasCommandOutput || (!reason && stack)) {
    options.detail = [...new Set([reason, stderr, stack].filter(Boolean))].join("\n\n");
    options.detailCollapsed = true;
  } else if (reason) {
    options.detail = reason;
    if (stack && stack !== reason) options.stack = stack;
  }
  const notification = lumine.notifications.addError(message, options);

  // A native-module build failure on Windows almost always means the C/C++
  // toolchain is missing; point the user at it, mirroring the old ErrorView.
  if (error.packageInstallError && process.platform === "win32" && packageManager) {
    packageManager.checkNativeBuildTools().catch(() => {
      lumine.notifications.addWarning("Compiler tools not found", {
        dismissable: true,
        description:
          "Packages that depend on modules containing C/C++ code will fail to " +
          "install. Please install Python and Visual Studio, then run " +
          "`lumine -p install --check` to test compiling a native module.",
      });
    });
  }

  return notification;
};
