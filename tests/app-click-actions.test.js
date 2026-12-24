const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");

function loadClickActions(dom) {
  delete require.cache[require.resolve("../frontend/app-click-actions.js")];
  const previousWindow = global.window;
  global.window = dom.window;
  require("../frontend/app-click-actions.js");
  return () => {
    global.window = previousWindow;
  };
}

test("click actions open source archive with dataset values", () => {
  const dom = new JSDOM("<button data-source-archive-file=\"file.pdf\" data-source-archive-source=\"src-1\" data-source-archive-label=\"PDF\"></button>");
  const restore = loadClickActions(dom);
  const calls = [];

  const clickActions = window.WikiAppClickActions.create({
    document: dom.window.document,
    actions: {
      openSourceArchive: (...args) => calls.push(args)
    }
  });
  const action = clickActions.find((item) => item.selector === "[data-source-archive-file]");
  const event = new dom.window.Event("click", { cancelable: true });

  action.run(dom.window.document.querySelector("button"), event);

  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(calls, [["src-1", "file.pdf", "PDF"]]);
  restore();
});

test("click actions scroll wiki toc links to anchors", () => {
  const dom = new JSDOM("<a href=\"#section-a\"></a><h2 id=\"section-a\" tabindex=\"-1\"></h2>");
  const restore = loadClickActions(dom);
  const anchor = dom.window.document.querySelector("#section-a");
  let scrolled = null;
  let focused = null;
  anchor.scrollIntoView = (options) => { scrolled = options; };
  anchor.focus = (options) => { focused = options; };

  const clickActions = window.WikiAppClickActions.create({
    document: dom.window.document,
    actions: {}
  });
  const action = clickActions.find((item) => item.selector === ".wiki-toc a[href^=\"#\"]");
  const event = new dom.window.Event("click", { cancelable: true });

  action.run(dom.window.document.querySelector("a"), event);

  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(scrolled, { behavior: "smooth", block: "start" });
  assert.deepEqual(focused, { preventScroll: true });
  restore();
});

test("click actions scroll company evidence chips to source rows without hash navigation", () => {
  const dom = new JSDOM(`
    <section id="entry-company-evidence">
      <div class="company-evidence-sources"><a href="#source-C001-01-P1">C001-01-P1</a></div>
    </section>
    <table><tbody><tr id="source-C001-01-P1"><td>来源</td></tr></tbody></table>
  `);
  dom.window.setTimeout = (callback) => {
    callback();
    return 1;
  };
  const restore = loadClickActions(dom);
  const row = dom.window.document.querySelector("#source-C001-01-P1");
  let scrolled = null;
  let focused = null;
  let highlightedDuringScroll = false;
  row.scrollIntoView = (options) => {
    highlightedDuringScroll = row.classList.contains("source-row-highlight");
    scrolled = options;
  };
  row.focus = (options) => { focused = options; };

  const clickActions = window.WikiAppClickActions.create({
    document: dom.window.document,
    actions: {}
  });
  const action = clickActions.find((item) => item.selector.includes("#entry-company-evidence .company-evidence-sources"));
  const event = new dom.window.Event("click", { cancelable: true });

  action.run(dom.window.document.querySelector("a"), event);

  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(scrolled, { behavior: "smooth", block: "center" });
  assert.deepEqual(focused, { preventScroll: true });
  assert.equal(row.getAttribute("tabindex"), "-1");
  assert.equal(highlightedDuringScroll, true);
  restore();
});

test("click actions delegate inline source chips so deferred source rows can be rendered", () => {
  const dom = new JSDOM(`
    <div class="entry-inline-sources">
      <a href="#source-C001-01-P1">C001-01-P1</a>
    </div>
  `);
  const restore = loadClickActions(dom);
  const opened = [];
  const clickActions = window.WikiAppClickActions.create({
    document: dom.window.document,
    actions: {
      openEntrySourceReference: (id) => opened.push(id)
    }
  });
  const action = clickActions.find((item) => item.selector.includes(".entry-inline-sources"));
  const event = new dom.window.Event("click", { cancelable: true });

  action.run(dom.window.document.querySelector("a"), event);

  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(opened, ["source-C001-01-P1"]);
  restore();
});

test("click actions open US company search results with title", () => {
  const dom = new JSDOM("<button data-search-us-company=\"us_acme_ai\" data-us-company-title=\"Acme AI\"></button>");
  const restore = loadClickActions(dom);
  const calls = [];

  const clickActions = window.WikiAppClickActions.create({
    document: dom.window.document,
    actions: {
      openUsCompanySearchResult: (...args) => calls.push(args)
    }
  });
  const action = clickActions.find((item) => item.selector === "[data-search-us-company]");

  action.run(dom.window.document.querySelector("button"));

  assert.deepEqual(calls, [["us_acme_ai", "Acme AI"]]);
  restore();
});

test("click actions download entry PPTX by entry id", () => {
  const dom = new JSDOM("<button data-download-entry-pptx=\"entry_1\"></button>");
  const restore = loadClickActions(dom);
  const calls = [];
  const clickActions = window.WikiAppClickActions.create({
    document: dom.window.document,
    actions: { downloadEntryPptx: (...args) => calls.push(args) }
  });
  const action = clickActions.find((item) => item.selector === "[data-download-entry-pptx]");

  action.run(dom.window.document.querySelector("button"));

  assert.deepEqual(calls, [["entry_1"]]);
  restore();
});

test("click actions open US company controls through visible US navigation", () => {
  const dom = new JSDOM("<button data-us-company=\"us_native_ai\" data-us-company-title=\"Native AI\"></button>");
  const restore = loadClickActions(dom);
  const calls = [];

  const clickActions = window.WikiAppClickActions.create({
    document: dom.window.document,
    actions: {
      openUsCompanySearchResult: (...args) => calls.push(args)
    }
  });
  const action = clickActions.find((item) => item.selector === "[data-us-company]");

  action.run(dom.window.document.querySelector("button"));

  assert.deepEqual(calls, [["us_native_ai", "Native AI"]]);
  restore();
});

test("click actions delegate operation detail and filter controls", () => {
  const dom = new JSDOM(`
    <summary data-operation-detail="job:1"></summary>
    <button data-operation-draft="draft_1"></button>
    <button data-operation-cancel="job_1"></button>
    <button data-operation-filter-kind="state" data-operation-filter-value="attention"></button>
  `);
  const restore = loadClickActions(dom);
  const calls = [];
  const clickActions = window.WikiAppClickActions.create({
    document: dom.window.document,
    actions: {
      loadOperationDetail: (...args) => calls.push(["detail", ...args]),
      openOperationDraft: (...args) => calls.push(["draft", ...args]),
      cancelOperation: (...args) => calls.push(["cancel", ...args]),
      setOperationFilter: (...args) => calls.push(["filter", ...args])
    }
  });

  clickActions.find((item) => item.selector === "[data-operation-detail]")
    .run(dom.window.document.querySelector("summary"));
  let draftNavigationPrevented = false;
  clickActions.find((item) => item.selector === "[data-operation-draft]")
    .run(dom.window.document.querySelector("[data-operation-draft]"), {
      preventDefault: () => { draftNavigationPrevented = true; }
    });
  clickActions.find((item) => item.selector === "[data-operation-cancel]")
    .run(dom.window.document.querySelector("[data-operation-cancel]"));
  clickActions.find((item) => item.selector === "[data-operation-filter-kind]")
    .run(dom.window.document.querySelector("[data-operation-filter-kind]"));

  assert.deepEqual(calls, [
    ["detail", "job:1"],
    ["draft", "draft_1"],
    ["cancel", "job:job_1"],
    ["filter", "state", "attention"]
  ]);
  assert.equal(draftNavigationPrevented, true);
  restore();
});
