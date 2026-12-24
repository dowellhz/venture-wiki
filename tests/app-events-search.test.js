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

test("app events only submit global search on enter", () => {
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
  `);
  const previous = {
    window: global.window,
    document: global.document,
    Event: global.Event,
    KeyboardEvent: global.KeyboardEvent
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Event = dom.window.Event;
  global.KeyboardEvent = dom.window.KeyboardEvent;
  loadAppEvents();

  const calls = [];
  const actions = new Proxy({
    handleGlobalSearchInput: () => calls.push(["handleGlobalSearchInput"]),
    submitGlobalSearch: () => calls.push(["submitGlobalSearch"])
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const input = document.querySelector("#globalSearch");
  input.value = "测试公司";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

  assert.deepEqual(calls, [["submitGlobalSearch"]]);
  restoreGlobals(previous);
});

test("app events submit global search on native search event", () => {
  const dom = new JSDOM(`
    <input id="globalSearch" type="search" />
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
    submitGlobalSearch: () => calls.push(["submitGlobalSearch"])
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  document.querySelector("#globalSearch").dispatchEvent(new Event("search", { bubbles: true }));

  assert.deepEqual(calls, [["submitGlobalSearch"]]);
  restoreGlobals(previous);
});
