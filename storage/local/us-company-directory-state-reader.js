"use strict";

function createLocalUsCompanyDirectoryStateReader({
  readState,
  appendAuditEvent = async () => {},
  actor = "us-company-radar-admin"
} = {}) {
  async function readGeneratedUsCompanyEntries() {
    await appendAuditEvent("us_company.directory.local_projection_read", {
      actor,
      projection: "usCompanyEntries"
    });
    const state = await readState();
    return Array.isArray(state?.usCompanyEntries) ? state.usCompanyEntries : [];
  }

  return {
    readGeneratedUsCompanyEntries
  };
}

module.exports = {
  createLocalUsCompanyDirectoryStateReader
};
