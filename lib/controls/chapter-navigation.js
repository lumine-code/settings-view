const { collectDocuments, measureHeadings, headingAt } = require("./markdown-headings");

// Measure on layout changes, not on every wheel event. This also accounts for
// chapters disappearing under Modified and asynchronously loaded package docs.
module.exports = function trackChapters(port, slot, sections, { onSelect, packageName } = {}) {
  const documents = new Map();
  for (const section of sections) {
    const roots = collectDocuments(section, packageName);
    if (roots.length) documents.set(section, roots);
  }
  let visible = [];
  let end = 0;
  let active;
  let requested;
  const fit = documents.size ? new port.ownerDocument.defaultView.ResizeObserver(fitPath) : null;

  // Keep the leaf and as many complete parent labels as fit beside it.
  // Omitted labels remain measurable so widening the pane restores them.
  function fitPath() {
    const parts = Array.from(slot.children);
    if (!parts.length) return;
    const widths = parts.map((part) => part.scrollWidth);
    let remaining = slot.clientWidth - widths.reduce((a, b) => a + b, 0);
    let first = 0;
    if (remaining < 0) {
      remaining -= parseFloat(slot.ownerDocument.defaultView.getComputedStyle(slot).fontSize);
      while (remaining < 0 && first < parts.length - 1) remaining += widths[first++];
    }
    slot.classList.toggle("is-shortened", first > 0);
    for (let i = 0; i < parts.length; i++) {
      parts[i].classList.toggle("is-omitted", i < first);
    }
  }

  function renderPath(path, label) {
    fit?.disconnect();
    slot.classList.remove("is-shortened");
    if (!path || path.length < 2) {
      slot.removeAttribute("aria-label");
      slot.removeAttribute("role");
      slot.textContent = label ?? "";
      return;
    }
    slot.setAttribute("role", "group");
    slot.setAttribute("aria-label", path.join(" › "));
    const parts = path.map((text, index) => {
      const part = slot.ownerDocument.createElement("span");
      part.className = "settings-path-part";
      if (index) {
        const separator = slot.ownerDocument.createElement("span");
        separator.className = "icon-chevron-right";
        separator.setAttribute("aria-hidden", "true");
        part.appendChild(separator);
      }
      part.append(text);
      return part;
    });
    slot.replaceChildren(...parts);
    fit.observe(slot);
    // The leaf shrinks when labels are omitted. Only observe intrinsic sizes.
    for (const part of parts.slice(0, -1)) fit.observe(part);
  }

  function sync() {
    const top = port.scrollTop;
    if (requested && Math.abs(requested.top - top) > 1) requested = null;
    // The title stays in the list. Only show it in the bar after it scrolls out.
    const chapter = visible.findLast(({ threshold }) => threshold <= top + 1);
    const path = chapter?.points && headingAt(chapter.points, top + 1);
    const current = path ?? chapter?.section;
    if (current !== active) {
      active = current;
      renderPath(path, chapter?.section.label);
    }
    if (!onSelect || !visible.length) return;
    const entry =
      top > 0 && top >= end - 1
        ? visible.at(-1)
        : (visible.findLast(({ start }) => start <= top + 1) ?? visible[0]);
    onSelect(requested?.section ?? entry.section);
  }

  function measure() {
    const origin = port.getBoundingClientRect().top - port.scrollTop;
    visible = [];
    for (const section of sections) {
      if (!section.element.offsetHeight) continue;
      const start = section.element.getBoundingClientRect().top - origin;
      const threshold = section.title
        ? section.title.getBoundingClientRect().bottom - origin
        : start;
      const roots = documents.get(section);
      const points = roots && measureHeadings(roots, origin, section.label);
      visible.push({ section, start, threshold, points });
    }
    end = port.scrollHeight - port.clientHeight;
    if (requested && !visible.some(({ section }) => section === requested.section))
      requested = null;
    sync();
  }

  function jump(section) {
    measure();
    const entry = visible.find((item) => item.section === section);
    if (!entry) return;
    port.scrollTop = entry === visible[0] ? 0 : entry.start;
    // At the end several short sections may share the same clamped position.
    requested = { section, top: port.scrollTop };
    sync();
  }

  const resize = new port.ownerDocument.defaultView.ResizeObserver(measure);
  resize.observe(port);
  for (const section of sections) resize.observe(section.element);
  for (const roots of documents.values()) {
    for (const { root } of roots) resize.observe(root);
  }
  port.addEventListener("scroll", sync, { passive: true });
  slot.textContent = "";
  return {
    jump,
    dispose() {
      resize.disconnect();
      port.removeEventListener("scroll", sync);
      renderPath(null);
    },
  };
};
