const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { getSettingDescription } = require("../../lib/controls/rich-description");

describe("Rich descriptions", () => {
  beforeEach(() => {
    const config = {
      type: "object",
      properties: {
        plainText: {
          description: "Plain text description",
          type: "string",
          default: "",
        },
        italics: {
          description: "Description *with* italics",
          type: "string",
          default: "",
        },
        bold: {
          description: "Description **with** bold",
          type: "string",
          default: "",
        },
        link: {
          description: "Description [with](http://www.example.com) link",
          type: "string",
          default: "",
        },
        inlineCode: {
          description: "Description `with` inline code",
          type: "string",
          default: "",
        },
        lineBreak: {
          description: "Description with<br/> line break",
          type: "string",
          default: "",
        },
        strikethrough: {
          description: "Description ~~with~~ strikethrough",
          type: "string",
          default: "",
        },
        image: {
          description:
            'Description without ![alt text](https://github.com/adam-p/markdown-here/raw/master/src/common/images/icon48.png "Logo Title Text 1") image',
          type: "string",
          default: "",
        },
        fencedBlockCode: {
          description: `Description without fenced block code
\`\`\`
Test
\`\`\`\
`,
          type: "string",
          default: "",
        },
        indentedBlockCode: {
          description: `\
Description without indented block code

    Test\
`,
          type: "string",
          default: "",
        },
        blockquote: {
          description: `\
Description without blockquote

> Test\
`,
          type: "string",
          default: "",
        },
        html: {
          description: `\
Description without html

<html>Test</html>\
`,
          type: "string",
          default: "",
        },
        heading: {
          description: `\
Description without heading

## Test\
`,
          type: "string",
          default: "",
        },
        orderedList: {
          description: `\
Description without ordered list

1. Test
2. Test
3. Test\
`,
          type: "string",
          default: "",
        },
        unorderedList: {
          description: `\
Description without unordered list

* Test
* Test
* Test\
`,
          type: "string",
          default: "",
        },
        table: {
          description: `\
Description without table

<table><tr><td>Test</td></tr></table>\
`,
          type: "string",
          default: "",
        },
        multipleParagraphs: {
          description: `\
First paragraph

Second paragraph\
`,
          type: "string",
          default: "",
        },
      },
    };

    lumine.config.setSchema("foo", config);
  });

  it("reuses sanitized descriptions until the source text changes", (t) => {
    const schema = lumine.config.getSchema("foo.bold");
    schema.description = "A **title**";
    const render = t.mock.method(lumine.tools.markdown, "render");
    assert.equal(getSettingDescription("foo.bold"), "A <strong>title</strong>");
    assert.equal(getSettingDescription("foo.bold"), "A <strong>title</strong>");
    assert.equal(render.mock.callCount(), 1);
    schema.description = "Revised *title*";
    assert.equal(getSettingDescription("foo.bold"), "Revised <em>title</em>");
    assert.equal(render.mock.callCount(), 2);
  });

  describe("supported Markdown", () => {
    it("handles plain text", () =>
      assert.deepEqual(getSettingDescription("foo.plainText"), "Plain text description"));

    it("handles italics", () =>
      assert.deepEqual(getSettingDescription("foo.italics"), "Description <em>with</em> italics"));

    it("handles bold", () =>
      assert.deepEqual(
        getSettingDescription("foo.bold"),
        "Description <strong>with</strong> bold",
      ));

    it("handles links", () =>
      assert.deepEqual(
        getSettingDescription("foo.link"),
        'Description <a href="http://www.example.com">with</a> link',
      ));

    it("handles inline code", () =>
      assert.deepEqual(
        getSettingDescription("foo.inlineCode"),
        "Description <code>with</code> inline code",
      ));

    it("handles line breaks", () =>
      assert.deepEqual(getSettingDescription("foo.lineBreak"), "Description with<br> line break"));

    it("handles strikethrough", () =>
      assert.deepEqual(
        getSettingDescription("foo.strikethrough"),
        "Description <s>with</s> strikethrough",
      ));
  });

  describe("unsupported Markdown", () => {
    it("strips images", () =>
      assert.deepEqual(getSettingDescription("foo.image"), "Description without  image"));

    it("strips fenced code blocks", () =>
      assert.deepEqual(
        getSettingDescription("foo.fencedBlockCode"),
        "Description without fenced block code",
      ));

    it("strips indented code blocks", () =>
      assert.deepEqual(
        getSettingDescription("foo.indentedBlockCode"),
        "Description without indented block code",
      ));

    it("strips blockquotes", () =>
      assert.deepEqual(getSettingDescription("foo.blockquote"), "Description without blockquote"));

    it("strips html elements", () =>
      assert.deepEqual(getSettingDescription("foo.html"), "Description without html"));

    it("strips headings", () =>
      assert.deepEqual(getSettingDescription("foo.heading"), "Description without heading"));

    it("strips ordered lists", () =>
      assert.deepEqual(
        getSettingDescription("foo.orderedList"),
        "Description without ordered list",
      ));

    it("strips unordered lists", () =>
      assert.deepEqual(
        getSettingDescription("foo.unorderedList"),
        "Description without unordered list",
      ));

    it("strips tables", () =>
      assert.deepEqual(getSettingDescription("foo.table"), "Description without table"));
  });

  describe("paragraphs", () => {
    it("unwraps a description that renders to one paragraph", () =>
      assert.deepEqual(getSettingDescription("foo.plainText"), "Plain text description"));

    it("keeps the wrappers when a description renders to several", () =>
      assert.deepEqual(
        getSettingDescription("foo.multipleParagraphs"),
        "<p>First paragraph</p>\n<p>Second paragraph</p>",
      ));
  });
});
