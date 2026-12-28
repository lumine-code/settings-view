// Measure on layout changes, not on every wheel event. This also accounts for
// chapters disappearing under Modified and asynchronously loaded package docs.
module.exports = function trackChapters(port, slot, sections, onSelect) {
  let visible = [];
  let end = 0;
  let active;
  let requested;

  function sync() {
    const top = port.scrollTop;
    if (requested && Math.abs(requested.top - top) > 1) requested = null;
    // The title stays in the list. Only show it in the bar after it scrolls out.
    const chapter = visible.findLast(({ threshold }) => threshold <= top + 1)?.section;
    if (chapter !== active) {
      active = chapter;
      slot.textContent = chapter?.label ?? "";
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
      visible.push({ section, start, threshold });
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
  port.addEventListener("scroll", sync, { passive: true });
  slot.textContent = "";
  return {
    jump,
    dispose() {
      resize.disconnect();
      port.removeEventListener("scroll", sync);
      slot.textContent = "";
    },
  };
};
