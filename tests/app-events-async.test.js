const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
const { loadAppEvents } = require("./helpers/frontend-script-loader.js");

function restoreGlobals(previous) {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete global[key];
    else global[key] = value;
  }
}

test("app events mark pagination buttons pending immediately", () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <input id="uploaderInput" />
    <form id="companyIngestForm"></form>
    <form id="personIngestForm"></form>
    <form id="researchReportIngestForm"></form>
    <form id="qaForm"></form>
    <textarea id="qaQuestion"></textarea>
    <form id="entryForm"></form>
    <button id="newEntryBtn"></button>
    <button id="cancelEntryBtn"></button>
    <dialog id="entryDialog"></dialog>
    <button id="seedBtn"></button>
    <nav class="company-pagination">
      <button type="button" data-company-page="2">2</button>
    </nav>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  loadAppEvents();

  const calls = [];
  const actions = new Proxy({
    setCompanyDirectoryPage: (page) => calls.push(["setCompanyDirectoryPage", page])
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const button = document.querySelector("[data-company-page]");
  button.click();

  assert.equal(button.classList.contains("pending"), true);
  assert.equal(button.getAttribute("aria-busy"), "true");
  assert.deepEqual(calls, [["setCompanyDirectoryPage", "2"]]);
  restoreGlobals(previous);
});

test("app events open a company row inside the styled company table", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <input id="uploaderInput" />
    <form id="companyIngestForm"></form>
    <form id="personIngestForm"></form>
    <form id="researchReportIngestForm"></form>
    <form id="qaForm"></form>
    <textarea id="qaQuestion"></textarea>
    <form id="entryForm"></form>
    <button id="newEntryBtn"></button>
    <button id="cancelEntryBtn"></button>
    <dialog id="entryDialog"></dialog>
    <button id="seedBtn"></button>
    <div class="company-list-report" data-directory-list-table data-directory-list-layout="standard">
      <button type="button" data-directory-list-row data-company-directory-row data-entry="company_1" data-entry-title="测试公司">测试公司</button>
    </div>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  loadAppEvents();

  const calls = [];
  const actions = new Proxy({
    openEntry: (...args) => calls.push(["openEntry", ...args]),
    openCompanyDirectoryList: () => calls.push(["openCompanyDirectoryList"])
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  document.querySelector("[data-entry]").click();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(calls, [["openEntry", "company_1", "测试公司"]]);
  restoreGlobals(previous);
});

test("app events open an overseas row inside the shared list table", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <input id="uploaderInput" />
    <form id="companyIngestForm"></form>
    <form id="personIngestForm"></form>
    <form id="researchReportIngestForm"></form>
    <form id="qaForm"></form>
    <textarea id="qaQuestion"></textarea>
    <form id="entryForm"></form>
    <button id="newEntryBtn"></button>
    <button id="cancelEntryBtn"></button>
    <dialog id="entryDialog"></dialog>
    <button id="seedBtn"></button>
    <div class="company-list-report" data-directory-list-table data-directory-list-layout="standard">
      <button type="button" data-directory-list-row data-us-company="us_acme" data-us-company-title="Acme AI">Acme AI</button>
    </div>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  loadAppEvents();

  const calls = [];
  const actions = new Proxy({
    openUsCompanySearchResult: (...args) => calls.push(["openUsCompanySearchResult", ...args]),
    openCompanyDirectoryList: () => calls.push(["openCompanyDirectoryList"])
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  document.querySelector("[data-us-company]").click();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(calls, [["openUsCompanySearchResult", "us_acme", "Acme AI"]]);
  restoreGlobals(previous);
});

test("app events ignore deferred render flushes from unrelated key and mouse events", () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <input id="uploaderInput" />
    <form id="companyIngestForm"></form>
    <form id="personIngestForm"></form>
    <form id="researchReportIngestForm"></form>
    <form id="qaForm"></form>
    <textarea id="qaQuestion"></textarea>
    <form id="entryForm"></form>
    <button id="newEntryBtn"></button>
    <button id="cancelEntryBtn"></button>
    <dialog id="entryDialog"></dialog>
    <button id="seedBtn"></button>
    <button id="outsideButton" type="button">outside</button>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event,
    KeyboardEvent: global.KeyboardEvent,
    MouseEvent: global.MouseEvent
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  global.KeyboardEvent = dom.window.KeyboardEvent;
  global.MouseEvent = dom.window.MouseEvent;
  loadAppEvents();

  const calls = [];
  const actions = new Proxy({
    flushDeferredEntryDetailRender: () => calls.push("entry"),
    flushDeferredAppRender: () => calls.push("app"),
    flushDeferredBatchResultsRender: () => calls.push("batch")
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const outsideButton = document.querySelector("#outsideButton");
  outsideButton.dispatchEvent(new KeyboardEvent("keyup", { key: "a", bubbles: true }));
  outsideButton.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

  assert.deepEqual(calls, []);
  restoreGlobals(previous);
});

test("app events flush deferred renders only for relevant interaction areas", () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <input id="uploaderInput" />
    <form id="companyIngestForm"></form>
    <form id="personIngestForm"></form>
    <form id="researchReportIngestForm"></form>
    <form id="qaForm"></form>
    <textarea id="qaQuestion"></textarea>
    <form id="entryForm"></form>
    <button id="newEntryBtn"></button>
    <button id="cancelEntryBtn"></button>
    <dialog id="entryDialog"></dialog>
    <button id="seedBtn"></button>
    <section class="view active">
      <article id="entryDetail"><input id="entryInput" /></article>
      <div id="batchIngestResults"><button id="batchButton" type="button">batch</button></div>
    </section>
    <section id="modelConfig"><input id="modelInput" /></section>
    <section id="userManagementConfig"><input id="userInput" /></section>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event,
    KeyboardEvent: global.KeyboardEvent,
    FocusEvent: global.FocusEvent
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  global.KeyboardEvent = dom.window.KeyboardEvent;
  global.FocusEvent = dom.window.FocusEvent;
  loadAppEvents();

  const calls = [];
  const actions = new Proxy({
    flushDeferredEntryDetailRender: () => calls.push("entry"),
    flushDeferredAppRender: () => calls.push("app"),
    flushDeferredBatchResultsRender: () => calls.push("batch"),
    flushDeferredAdminConfigRender: () => calls.push("admin"),
    flushDeferredUserManagementRender: () => calls.push("user")
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  document.querySelector("#entryInput").dispatchEvent(new KeyboardEvent("keyup", { key: "a", bubbles: true }));
  document.querySelector("#batchButton").dispatchEvent(new KeyboardEvent("keyup", { key: "a", bubbles: true }));
  document.querySelector("#modelInput").dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  document.querySelector("#userInput").dispatchEvent(new FocusEvent("focusout", { bubbles: true }));

  assert.deepEqual(calls, ["entry", "app", "app", "batch", "admin", "user"]);
  restoreGlobals(previous);
});

test("app events await US radar async click actions", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <input id="uploaderInput" />
    <form id="companyIngestForm"></form>
    <form id="personIngestForm"></form>
    <form id="researchReportIngestForm"></form>
    <form id="qaForm"></form>
    <textarea id="qaQuestion"></textarea>
    <form id="entryForm"></form>
    <button id="newEntryBtn"></button>
    <button id="cancelEntryBtn"></button>
    <dialog id="entryDialog"></dialog>
    <button id="seedBtn"></button>
    <button data-us-radar-save>保存配置</button>
    <button data-us-radar-add-company>添加并处理</button>
    <button data-us-radar-action="scan">发现新公司</button>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  loadAppEvents();

  const calls = [];
  const actions = new Proxy({
    saveUsCompanyRadarConfig: async () => {
      await Promise.resolve();
      calls.push("save");
    },
    addManualUsCompany: async () => {
      await Promise.resolve();
      calls.push("add");
    },
    runUsCompanyRadarAction: async (action) => {
      await Promise.resolve();
      calls.push(action);
    }
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  document.querySelector("[data-us-radar-save]").click();
  document.querySelector("[data-us-radar-add-company]").click();
  document.querySelector("[data-us-radar-action]").click();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(calls, ["save", "add", "scan"]);
  restoreGlobals(previous);
});

test("app events do not replace US radar controls between mouseup and click", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <input id="uploaderInput" />
    <form id="companyIngestForm"></form>
    <form id="personIngestForm"></form>
    <form id="researchReportIngestForm"></form>
    <form id="qaForm"></form>
    <textarea id="qaQuestion"></textarea>
    <form id="entryForm"></form>
    <button id="newEntryBtn"></button>
    <button id="cancelEntryBtn"></button>
    <dialog id="entryDialog"></dialog>
    <button id="seedBtn"></button>
    <section class="view active">
      <button data-us-radar-action="archive-candidate" data-us-radar-candidate-id="candidate_1">忽略</button>
    </section>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event,
    MouseEvent: global.MouseEvent
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  global.MouseEvent = dom.window.MouseEvent;
  loadAppEvents();

  const calls = [];
  const actions = new Proxy({
    flushDeferredAppRender: () => calls.push("flush"),
    runUsCompanyRadarAction: (action, candidateId) => calls.push([action, candidateId])
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const button = document.querySelector("[data-us-radar-action]");
  button.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  button.click();

  assert.deepEqual(calls, [["archive-candidate", "candidate_1"]]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls, [["archive-candidate", "candidate_1"], "flush"]);
  restoreGlobals(previous);
});

test("app events show pending feedback and prevent duplicate destructive clicks", async () => {
  const dom = new JSDOM(`
    <input id="globalSearch" />
    <input id="uploaderInput" />
    <form id="companyIngestForm"></form>
    <form id="personIngestForm"></form>
    <form id="researchReportIngestForm"></form>
    <form id="qaForm"></form>
    <textarea id="qaQuestion"></textarea>
    <form id="entryForm"></form>
    <button id="newEntryBtn"></button>
    <button id="cancelEntryBtn"></button>
    <dialog id="entryDialog"></dialog>
    <button id="seedBtn"></button>
    <button type="button" data-delete-entry="entry_1">删除</button>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  loadAppEvents();

  let resolveDelete;
  const calls = [];
  const deletePromise = new Promise((resolve) => {
    resolveDelete = resolve;
  });
  const actions = new Proxy({
    deleteEntry: (entryId) => {
      calls.push(["deleteEntry", entryId]);
      return deletePromise;
    }
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const button = document.querySelector("[data-delete-entry]");
  button.click();
  button.click();

  assert.equal(button.disabled, true);
  assert.equal(button.textContent, "删除中...");
  assert.equal(button.classList.contains("action-pending"), true);
  assert.equal(button.getAttribute("aria-busy"), "true");
  assert.deepEqual(calls, [["deleteEntry", "entry_1"]]);

  resolveDelete();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(button.disabled, false);
  assert.equal(button.textContent, "删除");
  assert.equal(button.classList.contains("action-pending"), false);
  assert.equal(button.hasAttribute("aria-busy"), false);
  restoreGlobals(previous);
});
