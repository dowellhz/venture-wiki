"use strict";

const { normalizeCompactMarkdownTables } = require("./markdown-table-normalizer.js");
const { matchSourceCitations, stripAnyCitations, stripSourceCitations } = require("./citation-utils.js");
const { normalizeSectionMapLeadingCommas, stripOrphanLeadingCommas } = require("./section-punctuation-normalizer.js");
const {
  buildGeneratedTerminologyInstruction,
  buildTranslationTerminologyInstruction,
  normalizeGeneratedTerminology
} = require("./translation-terminology-service.js");

module.exports = {
  ...require("./translation-citation-service.js"),
  buildGeneratedTerminologyInstruction,
  buildTranslationTerminologyInstruction,
  normalizeCompactMarkdownTables,
  normalizeGeneratedTerminology,
  normalizeSectionMapLeadingCommas,
  matchSourceCitations,
  stripAnyCitations,
  stripOrphanLeadingCommas,
  stripSourceCitations
};
