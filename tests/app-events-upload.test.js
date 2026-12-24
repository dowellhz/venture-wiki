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

test("app events keep dropped upload files in the file input", () => {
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
    <label class="ingest-upload-drop">
      <input id="companyFileInput" type="file" multiple />
    </label>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event,
    DataTransfer: global.DataTransfer
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  global.DataTransfer = class {
    constructor() {
      this.files = [];
      this.items = { add: (file) => this.files.push(file) };
    }
  };
  loadAppEvents();

  const actions = new Proxy({}, { get: () => () => {} });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const input = document.querySelector("#companyFileInput");
  Object.defineProperty(input, "files", { configurable: true, writable: true, value: [] });
  let changed = false;
  input.addEventListener("change", () => { changed = true; });
  const file = new dom.window.File(["hello"], "memo.pdf", { type: "application/pdf" });
  const drop = new dom.window.Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", {
    value: { types: ["Files"], files: [file] }
  });

  const allowed = document.querySelector(".ingest-upload-drop").dispatchEvent(drop);

  assert.equal(allowed, false);
  assert.equal(drop.defaultPrevented, true);
  assert.equal(input.files.length, 1);
  assert.equal(input.files[0].name, "memo.pdf");
  assert.equal(changed, true);
  restoreGlobals(previous);
});

test("app events bind dropped upload files to existing plain file labels", () => {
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
    <label>
      文件
      <input id="companyFileInput" type="file" multiple />
    </label>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event,
    DataTransfer: global.DataTransfer
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  global.DataTransfer = class {
    constructor() {
      this.files = [];
      this.items = { add: (file) => this.files.push(file) };
    }
  };
  loadAppEvents();

  const actions = new Proxy({}, { get: () => () => {} });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const input = document.querySelector("#companyFileInput");
  Object.defineProperty(input, "files", { configurable: true, writable: true, value: [] });
  const file = new dom.window.File(["hello"], "memo.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  });
  const drop = new dom.window.Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", {
    value: { types: ["Files"], files: [file] }
  });

  const allowed = input.closest("label").dispatchEvent(drop);

  assert.equal(allowed, false);
  assert.equal(drop.defaultPrevented, true);
  assert.equal(input.files.length, 1);
  assert.equal(input.files[0].name, "memo.pptx");
  restoreGlobals(previous);
});

test("app events prevent browser navigation when files are dropped outside upload zones", () => {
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
    <label class="ingest-upload-drop"><input type="file" /></label>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event,
    DataTransfer: global.DataTransfer
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  global.DataTransfer = class {
    constructor() {
      this.files = [];
      this.items = { add: (file) => this.files.push(file) };
    }
  };
  loadAppEvents();

  const actions = new Proxy({}, { get: () => () => {} });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const drop = new dom.window.Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", {
    value: { types: ["Files"], files: [new dom.window.File(["hello"], "memo.pdf")] }
  });

  const allowed = document.body.dispatchEvent(drop);

  assert.equal(allowed, false);
  assert.equal(drop.defaultPrevented, true);
  restoreGlobals(previous);
});

test("app events show selected upload files in the visible drop zone", () => {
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
    <label class="ingest-upload-drop">
      <span class="ingest-upload-box">
        <span><svg viewBox="0 0 24 24"></svg>点击选择文件</span>
        <em>或拖拽文件到此处上传</em>
        <small>支持 TXT、PDF、DOCX、PPTX、XLSX、HTML 等资料</small>
      </span>
      <input id="companyFileInput" type="file" multiple />
    </label>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event,
    DataTransfer: global.DataTransfer
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  global.DataTransfer = class {
    constructor() {
      this.files = [];
      this.items = { add: (file) => this.files.push(file) };
    }
  };
  loadAppEvents();

  const actions = new Proxy({}, { get: () => () => {} });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const zone = document.querySelector(".ingest-upload-drop");
  const input = document.querySelector("#companyFileInput");
  Object.defineProperty(input, "files", { configurable: true, writable: true, value: [] });
  assert.equal(zone.querySelector("svg") instanceof dom.window.SVGElement, true);

  const drop = new dom.window.Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", {
    value: {
      types: ["Files"],
      files: [
        new dom.window.File(["a"], "memo.pdf", { type: "application/pdf" }),
        new dom.window.File(["b"], "deck.pptx", {
          type: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        })
      ]
    }
  });

  zone.dispatchEvent(drop);

  assert.equal(zone.classList.contains("has-files"), true);
  assert.match(zone.querySelector(".ingest-upload-box").textContent, /已选择 2 个文件/);
  assert.match(zone.querySelector(".ingest-upload-box").textContent, /memo\.pdf、deck\.pptx/);
  restoreGlobals(previous);
});

test("app events update ingest textarea character counters", () => {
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
    <label class="ingest-textarea-field">
      <textarea id="companyPasteInput" maxlength="12"></textarea>
      <span class="ingest-textarea-limit">0 / 5000</span>
    </label>
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event,
    DataTransfer: global.DataTransfer
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  delete global.DataTransfer;
  loadAppEvents();

  const actions = new Proxy({}, { get: () => () => {} });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const textarea = document.querySelector("#companyPasteInput");
  const limit = document.querySelector(".ingest-textarea-limit");
  assert.equal(limit.textContent, "0 / 12");

  textarea.value = "蓝海储能";
  textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));

  assert.equal(limit.textContent, "4 / 12");
  restoreGlobals(previous);
});
