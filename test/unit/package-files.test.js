const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const packageFiles = require("../../lib/packages/package-files");

test("package listings sort without regard to case and preserve exact extension selection", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-docs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ["beta.md", "Alpha.md", "D.MD", "C.md"])
    fs.writeFileSync(path.join(dir, name), "");
  const names = (extension) => packageFiles(dir, extension).map((file) => path.basename(file));
  assert.deepEqual(names(), ["Alpha.md", "beta.md", "C.md", "D.MD"]);
  assert.deepEqual(names(".md"), ["Alpha.md", "beta.md", "C.md"]);
  assert.deepEqual(packageFiles(path.join(dir, "missing")), []);
  assert.deepEqual(packageFiles(path.join(dir, "beta.md")), []);
});

test("an unreadable existing directory still reports the underlying listing error", (t) => {
  const error = Object.assign(new Error("Cannot read directory"), { code: "EACCES" });
  t.mock.method(fs, "readdirSync", () => {
    throw error;
  });
  assert.throws(
    () => packageFiles(__dirname),
    (cause) => cause === error,
  );
});
