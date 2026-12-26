module.exports = {
  getSettingTitle(keyPath, name) {
    const title = lumine.config.getSchema(keyPath)?.title;
    if (title) return title;
    // Keep dotted setting segments and the original spacing of capital runs.
    return (name || "")
      .replace(/([A-Z])|_+/g, " $1")
      .trim()
      .split(".")
      .map((part) =>
        part.toLowerCase() === "github" ? "GitHub" : part.charAt(0).toUpperCase() + part.slice(1),
      )
      .join(" ");
  },
};
