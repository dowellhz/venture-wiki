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

test("model provider change releases focus before rerendering linked fields", () => {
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
    <section id="modelConfig">
      <select data-runtime-model-role="main">
        <option value="openai">OpenAI</option>
        <option value="deepseek">DeepSeek</option>
      </select>
    </section>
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
    selectRuntimeModelProfile: (provider, role) => {
      calls.push({ provider, role, activeElement: document.activeElement });
    }
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const select = document.querySelector("[data-runtime-model-role]");
  select.value = "deepseek";
  select.focus();
  select.dispatchEvent(new Event("change", { bubbles: true }));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].provider, "deepseek");
  assert.equal(calls[0].role, "main");
  assert.notEqual(calls[0].activeElement, select);
  restoreGlobals(previous);
});
