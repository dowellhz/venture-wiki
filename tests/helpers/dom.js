"use strict";

const { JSDOM } = require("jsdom");

function createTestDom(markup = "", options = {}) {
  return new JSDOM(markup, {
    url: "http://127.0.0.1:1234/",
    ...options
  });
}

function installDomGlobals(dom, names = ["window", "document"]) {
  const previous = {};
  for (const name of names) {
    previous[name] = Object.getOwnPropertyDescriptor(global, name);
    Object.defineProperty(global, name, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: getDomGlobal(dom, name)
    });
  }
  return () => restoreGlobals(previous);
}

function getDomGlobal(dom, name) {
  if (name === "window") return dom.window;
  if (name === "document") return dom.window.document;
  return dom.window[name];
}

function restoreGlobals(previous) {
  for (const [key, descriptor] of Object.entries(previous)) {
    if (descriptor === undefined) {
      delete global[key];
    } else {
      Object.defineProperty(global, key, descriptor);
    }
  }
}

module.exports = {
  createTestDom,
  installDomGlobals,
  restoreGlobals
};
