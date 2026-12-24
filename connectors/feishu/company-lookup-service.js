const { findCompanyRecord } = require("./company-records.js");

function createFeishuCompanyLookupService({
  wikiRepositoryV2 = null,
  readConnectorState = null
} = {}) {
  async function findCompanyRecordByName({ entryId = "", companyName = "" } = {}) {
    const id = String(entryId || "").trim();
    if (id && wikiRepositoryV2?.entries?.getById) {
      const entry = await wikiRepositoryV2.entries.getById(id).catch(() => null);
      if (entry?.type === "公司" && entry.status === "已发布") return { kind: "entry", item: entry };
    }
    const name = String(companyName || "").trim();
    if (!name) return null;
    const record = await findRepositoryCompanyRecord(wikiRepositoryV2, name);
    if (record) return record;
    if (!readConnectorState) return null;
    const state = await readConnectorState();
    return findCompanyRecord(state, name);
  }

  return { findCompanyRecordByName };
}

async function findRepositoryCompanyRecord(wikiRepositoryV2, name) {
  if (wikiRepositoryV2?.entries?.findByNames) {
    const matches = await wikiRepositoryV2.entries.findByNames([name]).catch(() => []);
    const record = findCompanyRecord({ entries: matches || [], drafts: [] }, name, { entriesOnly: true });
    if (record) return record;
  }
  if (wikiRepositoryV2?.entries?.searchText) {
    const matches = await wikiRepositoryV2.entries.searchText(name, { limit: 8 }).catch(() => []);
    return findCompanyRecord({ entries: matches || [], drafts: [] }, name, { entriesOnly: true });
  }
  return null;
}

module.exports = {
  createFeishuCompanyLookupService
};
