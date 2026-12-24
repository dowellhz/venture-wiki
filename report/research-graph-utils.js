function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isHttpUrl(value) {
  return /^https?:\/\/\S+$/i.test(String(value || "").trim());
}

function sourceArchiveDefaultFile(source = {}) {
  if (source.archivePath) return "cleaned.md";
  return "parsed.txt";
}

module.exports = {
  escapeRegExp,
  isHttpUrl,
  sourceArchiveDefaultFile
};
