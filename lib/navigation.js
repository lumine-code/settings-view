// Panel IDs also occur in saved views. Display labels can change independently.
const scrolling = [
  "smoothScrolling",
  "wheelScrollMultiplier",
  "wheelScrollDuration",
  "altWheelScrollMultiplier",
  "commandScrollDuration",
  "commandScrollDistance",
];

const panels = [
  {
    id: "Search",
    icon: "search",
    enabled: () => lumine.config.get("settings-view.enableSettingsSearch"),
    create: (view) => new (require("./panels/search-settings-panel"))(view),
  },
  {
    id: "Core",
    label: "General",
    icon: "settings",
    namespace: "core",
    create: () => new (require("./panels/general-panel"))(),
    chapters: [
      [
        "Files and Projects",
        "ignoredNames",
        "excludeVcsIgnoredPaths",
        "followSymlinks",
        "reopenProjectMenuCount",
        "promptOnSaveConflictedFile",
        "closeDeletedFileTabs",
        "promptOnCloseDirtyBuffer",
      ],
      [
        "Windows and Panes",
        "destroyEmptyPanes",
        "closeEmptyWindows",
        "closeEmptyDetachedWindows",
        "showEmptyPaneLogo",
        "allowPendingPaneItems",
        "reuseOpenFilesAcrossPanes",
        "zoomFactor",
        "colorProfile",
        "allowWindowTransparency",
        "simpleFullScreenWindows",
      ],
      ["Startup", "openEmptyEditorOnStart", "restorePreviousState"],
      ["Scrolling", ...scrolling],
      ["Performance", "warnOnLargeFileLimit", "grammarLoadLimit", "maxTextEditors"],
    ],
  },
  {
    id: "Editor",
    icon: "code",
    namespace: "editor",
    create: () => new (require("./panels/editor-panel"))(),
    chapters: [
      ["Font and Encoding", "fileEncoding", "fontFamily", "fontSize", "lineHeight"],
      [
        "Indentation",
        "tabLength",
        "tabType",
        "softTabs",
        "atomicSoftTabs",
        "autoIndent",
        "autoIndentOnPaste",
      ],
      [
        "Wrapping",
        "softWrap",
        "softWrapMinColumn",
        "softWrapMaxColumn",
        "preferredLineLength",
        "softWrapHangingIndent",
      ],
      ["Invisibles", "showInvisibles", "invisibles", "showLineNumbers"],
      [
        "Editing",
        "multiCursorOnClick",
        "selectionClipboard",
        "undoGroupingInterval",
        "nonWordCharacters",
        "commentStart",
        "commentEnd",
        "commentDelimiters",
        "completions",
      ],
      [
        "Scrolling",
        ...scrolling,
        "middleClickScroll",
        "ctrlWheelScrollsAllPanes",
        "scrollZone",
        "scrollPastEnd",
      ],
      [
        "Performance",
        "unwrappedLineLengthLimit",
        "largeFileOptimizations",
        "softWrapDebounceInterval",
      ],
    ],
  },
  {
    id: "Git",
    icon: "git-branch",
    namespace: "git",
    create: () => new (require("./panels/git-settings-panel"))(),
    chapters: [
      ["General", "path", "diffAlgorithm"],
      [
        "Repository Discovery",
        "scanDepth",
        "watchDiscovery",
        "watchDepth",
        "maxCount",
        "excludedDirectories",
      ],
      ["Commits", "confirmCheckoutHeadRevision", "promptForGpgPassphrase"],
      ["Branch Protection", "protectedBranches", "protectCommits", "protectPushes"],
      ["Remote Operations", "confirmForcePush", "pullRebase"],
    ],
  },
  {
    id: "System",
    icon: "device-desktop",
    enabled: () => hasShell() || hasURI(),
    create: () => new (require("./panels/system-panel"))({ shell: hasShell(), uri: hasURI() }),
  },
  {
    id: "Keybindings",
    icon: "keyboard",
    create: () => new (require("./panels/keybindings-panel"))(),
  },
  {
    id: "Packages",
    icon: "package",
    create: (view) => new (require("./panels/installed-packages-panel"))(view, view.packageManager),
  },
  {
    id: "Themes",
    label: "Appearance",
    icon: "paintcan",
    namespace: "theme",
    create: (view) => new (require("./panels/themes-panel"))(view, view.packageManager),
  },
  {
    id: "Install",
    icon: "plus",
    create: (view) => new (require("./panels/install-panel"))(view, view.packageManager),
  },
  {
    id: "Update",
    label: "Updates",
    icon: "cloud-download",
    create: (view) => new (require("./panels/updates-panel"))(view, view.packageManager),
  },
];

function hasShell() {
  return process.platform === "win32" && require("lumine").WinShell != null;
}

function hasURI() {
  return lumine.config.getSchema("core.uriHandlerRegistration")?.type === "string";
}

const byId = new Map(panels.map((panel) => [panel.id, panel]));
const byNamespace = new Map(
  panels.filter((panel) => panel.namespace).map((panel) => [panel.namespace, panel]),
);
const routes = new Map([["uri-handling", "System"]]);
for (const { id, label } of panels) {
  routes.set(id.toLowerCase(), id);
  if (label) routes.set(label.toLowerCase(), id);
}

function destination(key) {
  const namespace = key.split(".")[0];
  let panel = byNamespace.get(namespace);
  if (key === "core.themes") panel = byId.get("Themes");
  if (key === "core.disabledPackages") panel = byId.get("Packages");
  if (key === "core.uriHandlerRegistration") panel = byId.get("System");
  const route =
    key === "core.uriHandlerRegistration"
      ? "uri-handling"
      : panel
        ? panel.id.toLowerCase()
        : "packages/" + namespace;
  return { panel, uri: "lumine://config/" + route };
}

module.exports = { panels, byId, byNamespace, routes, destination };
