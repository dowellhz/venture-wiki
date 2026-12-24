const { stripSourceCitations } = require("../text/citation-utils.js");

function cleanCell(value) {
  return stripSourceCitations(value ?? " ")
    .replace(/\r?\n+/g, " ")
    .replace(/\\\|/g, "|")
    .replace(/[｜]/g, "/")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-—]+$/g, "-");
}

function tableCell(value) {
  const text = cleanCell(value);
  return text && text !== "-" ? text.replace(/\|/g, "/") : "-";
}

function stripEmptyFields(row) {
  return Object.fromEntries(Object.entries(row || {}).filter(([, value]) => cleanCell(value) && cleanCell(value) !== "-"));
}

module.exports = {
  cleanCell,
  stripEmptyFields,
  tableCell
};
