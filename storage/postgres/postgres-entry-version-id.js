function buildEntryVersionId(entryId, versionNo, date = new Date()) {
  const yyyy = String(date.getFullYear()).padStart(4, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const safeEntryId = String(entryId || "entry").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "entry";
  return `version_${yyyy}${mm}${dd}_${safeEntryId}_${String(versionNo).padStart(3, "0")}`;
}

module.exports = { buildEntryVersionId };
