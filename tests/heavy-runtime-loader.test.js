"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");

test("heavy runtime loader injects one script and shares concurrent requests", async () => {
  const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", {
    url: "http://127.0.0.1:1234/"
  });
  const previous = {
    document: global.document,
    CustomEvent: global.CustomEvent,
    MutationObserver: global.MutationObserver,
    dispatchEvent: global.dispatchEvent
  };
  global.document = dom.window.document;
  global.CustomEvent = dom.window.CustomEvent;
  global.MutationObserver = dom.window.MutationObserver;
  global.dispatchEvent = dom.window.dispatchEvent.bind(dom.window);
  delete require.cache[require.resolve("../frontend/heavy-runtime-loader.js")];
  const loader = require("../frontend/heavy-runtime-loader.js");

  const first = loader.ensure("researchGraph");
  const second = loader.ensure("researchGraph");
  const script = dom.window.document.querySelector("script[data-heavy-runtime-src]");
  global.WikiResearchGraphRenderer = { initResearchGraphs() {} };
  script.dispatchEvent(new dom.window.Event("load"));

  assert.equal(await first, global.WikiResearchGraphRenderer);
  assert.equal(await second, global.WikiResearchGraphRenderer);
  assert.equal(dom.window.document.querySelectorAll("script[data-heavy-runtime-src]").length, 1);

  Object.assign(global, previous);
  delete global.WikiResearchGraphRenderer;
});
