"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ENTRY_DETAIL_SCRIPTS = [
  "person-detail-view.js",
  "entry-detail-company-view.js",
  "entry-research-report-view.js",
  "entry-detail-entry-model.js",
  "entry-detail-top-actions-view.js",
  "entry-detail-person-profile-links.js",
  "entry-detail-person-profile-history.js",
  "entry-detail-person-profile-facts.js",
  "entry-detail-person-profile-view.js",
  "entry-detail-research-graph-controller.js",
  "entry-detail-hydration-controller.js",
  "company-detail-section-group-view.js",
  "entry-detail-article-renderer.js",
  "entry-detail-controller.js"
];

const APP_EVENT_MODULES = [
  "ingest-events-controller.js",
  "qa-events-controller.js",
  "app-click-actions.js",
  "app-events.js"
];

function loadEntryDetailController(context) {
  context.window.WikiMarkupText = require("../../shared/markup-text.js");
  vm.createContext(context);
  for (const script of ENTRY_DETAIL_SCRIPTS) runFrontendScript(context, script);
  return context.window.WikiEntryDetailController;
}

function loadAppEvents() {
  for (const script of APP_EVENT_MODULES) {
    const modulePath = path.join(__dirname, "../../frontend", script);
    delete require.cache[require.resolve(modulePath)];
    require(modulePath);
  }
  return global.window.WikiAppEvents;
}

function runFrontendScript(context, script) {
  const source = fs.readFileSync(path.join(__dirname, "../../frontend", script), "utf8");
  vm.runInContext(source, context);
}

module.exports = { loadAppEvents, loadEntryDetailController };
