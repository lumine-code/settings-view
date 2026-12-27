// A refreshed schema can replace the object or edit the description in place.
const descriptions = new WeakMap();

module.exports = {
  getSettingDescription(keyPath) {
    const schema = lumine.config.getSchema(keyPath);
    const description = schema?.description;
    if (!description) return "";
    const cached = descriptions.get(schema);
    if (cached?.description === description) return cached.html;

    const html = lumine.tools.markdown
      .render(description, {
        useTaskCheckbox: false,
        disableMode: "strict",
      })
      .trim();

    // A description that renders to a single paragraph is unwrapped so it sits
    // inline in the description element. One that renders to several keeps its
    // `<p>` wrappers — unwrapping only the first would rob it of the margin
    // that separates it from the next.
    const singleParagraph = /^<p>([\s\S]*)<\/p>$/.exec(html);
    const result =
      singleParagraph && !singleParagraph[1].includes("<p>") ? singleParagraph[1] : html;
    descriptions.set(schema, { description, html: result });
    return result;
  },
};
