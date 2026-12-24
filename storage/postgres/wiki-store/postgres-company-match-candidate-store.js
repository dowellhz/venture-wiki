"use strict";

const { findMatchingCompanyEntry } = require("../postgres-entry-merge-utils.js");

async function readMatchingCompanyEntryWithClient(client, entry = {}, { lockCandidates = false } = {}) {
  const query = typeof client === "function" ? client : (...args) => client.query(...args);
  const candidateResult = await query(`${companyMatchCandidateSql()}${lockCandidates ? " FOR UPDATE" : ""}`);
  const candidate = findMatchingCompanyEntry(
    (candidateResult.rows || []).map((row) => row.candidate).filter(Boolean),
    entry
  );
  if (!candidate?.id) return null;
  const fullResult = await query("SELECT data FROM wiki_entries WHERE id = $1 LIMIT 1", [candidate.id]);
  return fullResult.rows?.[0]?.data || null;
}

function companyMatchCandidateSql() {
  return `
    SELECT jsonb_build_object(
      'id', id,
      'title', title,
      'type', entry_type,
      'status', status,
      'companyAliases', COALESCE(data->'companyAliases', '[]'::jsonb),
      'aliases', COALESCE(data->'aliases', '[]'::jsonb),
      'companyIntroData', jsonb_build_object(
        'basicInfo', jsonb_build_object('公司名称', data#>'{companyIntroData,basicInfo,公司名称}')
      )
    ) AS candidate
    FROM wiki_entries
    WHERE entry_type = '公司'
  `;
}

module.exports = {
  readMatchingCompanyEntryWithClient,
  companyMatchCandidateSql
};
