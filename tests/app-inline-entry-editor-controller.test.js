const test = require("node:test");
const assert = require("node:assert/strict");

const inlineEditorApi = require("../frontend/app-inline-entry-editor-controller.js");

function createController(overrides = {}) {
  const calls = [];
  const nodes = {};
  const controller = inlineEditorApi.create({
    query: (selector) => nodes[selector] || null,
    entryDetailViewModel: {
      isInlineEditTarget: () => true
    },
    richTextEditorController: {
      mountCompanyIntroEditor: (input) => calls.push(["mountCompanyIntro", input]),
      mountGenericRichTextEditor: (input) => {
        calls.push(["mountGeneric", input]);
        return { id: "editor" };
      }
    },
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatEditorText: (value) => `formatted:${value}`,
    ...overrides
  });
  return { controller, calls, nodes };
}

test("app inline entry editor renders section and alias editors", () => {
  const { controller } = createController();

  const sectionHtml = controller.renderEntryInlineEdit(
    { id: "entry_1" },
    { kind: "section", title: "风险", body: "<正文>" }
  );
  assert.match(sectionHtml, /data-inline-entry-editor="section"/);
  assert.match(sectionHtml, /formatted:&lt;正文&gt;/);

  const aliasHtml = controller.renderEntryInlineEdit(
    { id: "entry_1" },
    { kind: "aliases", body: "别名" }
  );
  assert.match(aliasHtml, /textarea data-inline-entry-value/);
  assert.match(aliasHtml, /公司别名/);
});

test("app inline entry editor mounts company intro editor", () => {
  const { controller, calls, nodes } = createController();
  nodes["[data-inline-entry-editor]"] = { dataset: { inlineEntryEditor: "companyIntro" } };
  nodes["[data-inline-entry-value]"] = { value: "公司介绍" };

  controller.mountInlineEntryEditor();

  assert.equal(calls[0][0], "mountCompanyIntro");
  assert.equal(calls[0][1].initialValue, "公司介绍");
  assert.equal(calls[0][1].instanceKey, "inlineEntryEditor");
});

test("app inline entry editor mounts generic editor", () => {
  const owner = {};
  const { controller, calls, nodes } = createController({ global: owner });
  nodes["[data-inline-entry-editor]"] = { dataset: { inlineEntryEditor: "section" } };
  nodes["[data-inline-entry-value]"] = { value: "正文" };

  controller.mountInlineEntryEditor();

  assert.equal(calls[0][0], "mountGeneric");
  assert.equal(calls[0][1].initialValue, "正文");
  assert.equal(calls[0][1].instanceKey, "inlineEntryEditor:section");
});
