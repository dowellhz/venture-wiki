"use strict";

process.once("message", (payload) => {
  try {
    const { extractHtmlFallbackCandidates } = require("./html-fallback-extractor.js");
    process.send({ ok: true, candidates: extractHtmlFallbackCandidates(payload) });
  } catch (error) {
    process.send({ ok: false, error: error?.message || String(error) });
  }
});
