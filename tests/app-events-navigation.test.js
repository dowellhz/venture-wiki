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

test("app events clear active text selection before wiki navigation clicks", () => {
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
    <p id="entryDetail">selected company article text</p>
    <button type="button" data-type="公司">公司</button>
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
  const selection = dom.window.getSelection();
  const range = dom.window.document.createRange();
  range.selectNodeContents(dom.window.document.querySelector("#entryDetail"));
  selection.removeAllRanges();
  selection.addRange(range);
  let clearedSelection = false;
  const originalRemoveAllRanges = selection.removeAllRanges.bind(selection);
  selection.removeAllRanges = () => {
    clearedSelection = true;
    originalRemoveAllRanges();
  };
  loadAppEvents();

  const calls = [];
  const actions = new Proxy({
    openTypeFilter: (type) => calls.push(["openTypeFilter", type])
  }, { get: (target, key) => target[key] || (() => {}) });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  document.querySelector("[data-type]").click();

  assert.equal(clearedSelection, true);
  assert.deepEqual(calls, [["openTypeFilter", "公司"]]);
  assert.equal(selection.isCollapsed, true);
  restoreGlobals(previous);
});

test("app events handle wiki toc links without browser hash navigation", () => {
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
    <nav class="wiki-toc"><a href="#entry-section-1">本轮融资</a></nav>
    <section id="entry-section-1" tabindex="-1"></section>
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

  let scrolled = false;
  const anchor = document.querySelector("#entry-section-1");
  anchor.scrollIntoView = () => { scrolled = true; };
  anchor.focus = () => {};
  const actions = new Proxy({}, { get: () => () => {} });
  window.WikiAppEvents.bind({
    $: (selector) => document.querySelector(selector),
    document,
    actions
  });

  const click = new dom.window.MouseEvent("click", { bubbles: true, cancelable: true });
  const allowed = document.querySelector(".wiki-toc a").dispatchEvent(click);

  assert.equal(allowed, false);
  assert.equal(click.defaultPrevented, true);
  assert.equal(scrolled, true);
  restoreGlobals(previous);
});
