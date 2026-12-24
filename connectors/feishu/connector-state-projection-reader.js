"use strict";

const { findCompanyEntry } = require("./company-records.js");

function createFeishuConnectorProjectionReader({ readProjection, readEntryBundle } = {}) {
  if (typeof readProjection !== "function") throw new TypeError("Feishu connector projection reader is required");

  async function readConnectorState(scope = "", detail = {}) {
    const state = await readProjection();
    if (!state || typeof state !== "object") {
      throw Object.assign(new Error("Feishu connector projection is unavailable"), {
        code: "FEISHU_CONNECTOR_PROJECTION_UNAVAILABLE",
        retryable: true
      });
    }
    if (!requiresEntrySources(scope)) return state;
    if (typeof readEntryBundle !== "function") {
      throw Object.assign(new Error("Feishu entry source projection is unavailable"), {
        code: "FEISHU_ENTRY_SOURCE_PROJECTION_UNAVAILABLE",
        retryable: false
      });
    }
    const namedEntry = detail.companyName ? findCompanyEntry(state, detail.companyName) : null;
    const entryId = namedEntry?.id || String(detail.entryId || "").trim();
    if (!entryId) return state;
    const bundle = await readEntryBundle(entryId);
    if (!bundle?.entry) return state;
    return {
      ...state,
      entries: mergeEntry(state.entries, bundle.entry),
      sources: Array.isArray(bundle.state?.sources) ? bundle.state.sources : []
    };
  }

  return { readConnectorState };
}

function requiresEntrySources(scope) {
  return ["feishu.source_command", "feishu.ref.detail"].includes(String(scope || ""));
}

function mergeEntry(entries, entry) {
  return [entry, ...(Array.isArray(entries) ? entries : []).filter((item) => item?.id !== entry.id)];
}

module.exports = { createFeishuConnectorProjectionReader };
