"use strict";

const { createPostgresWikiDirectoryAccess } = require("../postgres-wiki-directory-access.js");
const { stableHash } = require("../postgres-wiki-utils.js");

function createDirectoryAccess({ query, withClient, investmentFieldTaxonomy, auditStore }) {
  return createPostgresWikiDirectoryAccess({
    query,
    withClient,
    investmentFieldTaxonomy,
    stableHash,
    recordAuditEventWithClient: auditStore.recordAuditEventWithClient
  });
}

module.exports = { createDirectoryAccess };
