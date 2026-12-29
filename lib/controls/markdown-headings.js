// Typeset equations consist of SVG paths. Retain the heading's original
// label when returning to the panel after those paths have replaced the TeX.
const originalLabels = new WeakMap();
const headingsSelector = "h1,h2,h3,h4,h5,h6";

function rememberHeadings(root) {
  for (const heading of root.querySelectorAll(headingsSelector)) {
    originalLabels.set(heading, heading.textContent);
  }
}

// Each rendered document has its own hierarchy, even when two files share
// the same heading ids. The package view replaces the root when reloading it.
function collectDocuments(section, packageName) {
  const readme = section.key === "readme";
  if (!readme && section.key !== "docs") return [];
  const selector = readme ? ".package-readme" : ".package-docs > .package-doc";
  return Array.from(section.element.querySelectorAll(selector), (root) => ({
    root,
    headings: Array.from(root.querySelectorAll(headingsSelector), (element) => {
      const level = Number(element.localName[1]);
      const text = (originalLabels.get(element) ?? element.textContent).trim().replace(/\s+/g, " ");
      const duplicate = readme && level === 1 && text.toLowerCase() === packageName.toLowerCase();
      return { element, level, label: duplicate ? "" : text };
    }),
  }));
}

function measureHeadings(documents, origin, sectionLabel) {
  const points = [];
  for (const { root, headings } of documents) {
    if (!root.offsetHeight) continue;
    const parents = [];
    // Drop the previous file's path as soon as the next document starts.
    points.push({ threshold: root.getBoundingClientRect().top - origin, path: [sectionLabel] });
    for (const { element, level, label } of headings) {
      const bounds = element.getBoundingClientRect();
      if (!bounds.height) continue;
      while (parents.length && parents.at(-1).level >= level) parents.pop();
      if (label) parents.push({ level, label });
      points.push({
        threshold: bounds.bottom - origin,
        path: [sectionLabel, ...parents.map((parent) => parent.label)],
      });
    }
  }
  return points;
}

function headingAt(points, top) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid].threshold <= top) low = mid + 1;
    else high = mid;
  }
  return points[low - 1]?.path;
}

module.exports = { collectDocuments, measureHeadings, headingAt, rememberHeadings };
