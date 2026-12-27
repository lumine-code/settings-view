const fs = require("node:fs");
const path = require("node:path");

// Keep the package's filename order stable across filesystems. A missing
// directory is normal for optional docs or a package that was just removed.
module.exports = function packageFiles(directory, extension) {
  let names;
  try {
    names = fs.readdirSync(directory);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR" || !fs.existsSync(directory)) return [];
    throw error;
  }
  if (extension) names = names.filter((name) => path.extname(name) === extension);
  return names
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
    .map((name) => path.join(directory, name));
};
