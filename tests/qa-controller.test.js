const assert = require("node:assert/strict");
const test = require("node:test");
const { createTestDom, installDomGlobals } = require("./helpers/dom.js");

test("qa controller updates entry qa panel without rerendering entry detail", () => {
  const dom = createTestDom(`
    <div id="entryDetail">
      <header class="entry-title">stable entry detail</header>
      <div class="entry-qa-float">old qa</div>
    </div>
  `);
  const restore = installDomGlobals(dom);
  delete require.cache[require.resolve("../frontend/qa-controller.js")];
  require("../frontend/qa-controller.js");

  let entryQaState = { entryId: "", open: false, pending: false, draftQuestion: "", lastQuestion: "", result: null };
  let detailRenderCount = 0;
  const controller = window.WikiQaController.create({
    $: (selector) => document.querySelector(selector),
    id: (prefix) => `${prefix}_1`,
    apiClient: {},
    hydrateAuditEvents: async () => {},
    renderQa: () => {},
    renderAdmin: () => {},
    renderEntryDetail: () => { detailRenderCount += 1; },
    renderEntryQaFloat: (entry) => `
      <div class="entry-qa-float ${entryQaState.open ? "open" : ""}">
        <button data-entry-qa-toggle="${entry.id}">问答</button>
        ${entryQaState.open ? `<section class="entry-qa-panel">${entry.title}</section>` : ""}
      </div>
    `,
    getEntryQaView: () => ({
      replaceEntryQaFloat(entry) {
        const current = document.querySelector(".entry-qa-float");
        if (!current) return false;
        const template = document.createElement("template");
        template.innerHTML = `
          <div class="entry-qa-float ${entryQaState.open ? "open" : ""}">
            <button data-entry-qa-toggle="${entry.id}">问答</button>
            ${entryQaState.open ? `<section class="entry-qa-panel">${entry.title}</section>` : ""}
          </div>
        `;
        current.replaceWith(template.content.querySelector(".entry-qa-float"));
        return true;
      }
    }),
    openSourceArchive: async () => {},
    getState: () => ({ entries: [{ id: "entry_1", title: "测试公司" }], sources: [] }),
    getQaResult: () => null,
    setQaResult: () => {},
    getQaMessages: () => [],
    setQaMessages: () => {},
    getEntryQaState: () => entryQaState,
    setEntryQaState: (next) => { entryQaState = next; },
    getEntryQaHistory: () => [],
    setEntryQaHistory: () => {}
  });

  const rendered = controller.toggleEntryQa("entry_1");

  assert.equal(rendered, undefined);
  assert.equal(detailRenderCount, 0);
  assert.equal(document.querySelector(".entry-title").textContent, "stable entry detail");
  assert.equal(document.querySelector(".entry-qa-float").classList.contains("open"), true);
  assert.equal(document.querySelector(".entry-qa-panel").textContent, "测试公司");
  restore();
});
