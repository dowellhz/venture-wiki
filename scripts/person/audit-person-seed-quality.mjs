import { createRequire } from "node:module";

import cliOutput from "../../shared/cli-output.js";
const { writeStdout } = cliOutput;

const require = createRequire(import.meta.url);
const { loadEnvFile } = require("../../shared/runtime-config.js");
const { createPostgresAuditRuntimeStorage } = require("../../storage/data-access/postgres-runtime-data-access.js");

const failOnInvalid = process.argv.includes("--fail-on-invalid");

await loadEnvFile(".env");

const { dataAccess: postgresWikiStore } = createPostgresAuditRuntimeStorage({ appendAuditEvent: async () => {} });

try {
  const state = await postgresWikiStore.readState();
  const entries = Array.isArray(state.entries) ? state.entries : [];
  const people = entries.filter((entry) => entry?.type === "人物");
  const autoSeeded = people.filter(isAutoSeededPerson);
  const coreTeam = people.filter(isCoreTeamPerson);
  const invalidAutoSeeded = autoSeeded.filter((entry) => hasInvalidSeedName(entry.title));
  const seedOnly = autoSeeded.filter(isSeedOnlyPerson);
  const roleCounts = {};
  const ownerCounts = {};
  for (const person of autoSeeded) {
    const role = getPersonRole(person);
    roleCounts[role] = (roleCounts[role] || 0) + 1;
    ownerCounts[person.owner || ""] = (ownerCounts[person.owner || ""] || 0) + 1;
  }
  const personEnrichmentJobs = await readPersonEnrichmentJobSummary(postgresWikiStore);

  const summary = {
    ok: invalidAutoSeeded.length === 0,
    peopleTotal: people.length,
    autoSeeded: autoSeeded.length,
    coreTeamTagged: coreTeam.length,
    nonCeoCore: coreTeam.filter((person) => !/CEO|首席执行官/i.test(getPersonRole(person))).length,
    invalidAutoSeededCount: invalidAutoSeeded.length,
    invalidAutoSeeded: invalidAutoSeeded.slice(0, 50).map(formatPerson),
    seedOnlyCount: seedOnly.length,
    seedOnlySamples: seedOnly.slice(0, 20).map(formatPerson),
    topRoles: topCounts(roleCounts),
    ownerCounts: topCounts(ownerCounts),
    personEnrichmentJobs
  };

  writeStdout(JSON.stringify(summary, null, 2));
  if (failOnInvalid && invalidAutoSeeded.length) process.exitCode = 1;
} finally {
  await postgresWikiStore.close?.().catch(() => {});
  process.exit(process.exitCode || 0);
}

function isAutoSeededPerson(entry = {}) {
  const owner = String(entry.owner || "");
  if (owner === "核心团队自动入库" || owner === "CEO 自动入库") return true;
  return (entry.versions || []).some((version) => /核心团队自动入库|CEO 自动入库/.test(String(version?.by || "")));
}

function isCoreTeamPerson(entry = {}) {
  return (entry.tags || []).includes("核心团队")
    || String(entry.owner || "").includes("核心团队")
    || (entry.versions || []).some((version) => String(version?.by || "").includes("核心团队"));
}

function isSeedOnlyPerson(entry = {}) {
  const profile = String(entry.personProfile?.profileText || entry.sections?.人物简介 || entry.summary || "");
  const sourceCoverage = Object.values(entry.personProfile?.sourceCoverage || {});
  return profile.length < 80 && sourceCoverage.includes("internal");
}

function getPersonRole(entry = {}) {
  return entry.personProfile?.currentTitle || (entry.personProfile?.companyRelations || [])[0]?.role || "";
}

function hasInvalidSeedName(value = "") {
  const text = String(value || "").trim();
  if (!text) return true;
  if (/^(信息|人物|团队|公司|来源|资料|简介|成员|高管|董事|经理|先生|女士)$/.test(text)) return true;
  if (/未披露|未知|暂无|不详|当前来源|可确认信息|需补充|人工核验/.test(text)) return true;
  if (/[。；;,，：、]|拥有|组建|团队|成员|负责|领域|首席|公司|项目|包括|来自/.test(text)) return true;
  if (/^[\u4e00-\u9fa5]{4}$/.test(text) && !isCompoundSurnameName(text)) return true;
  if (/^[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){1,3}$/.test(text)) {
    return text.split(/\s+/).some((token) => token.length === 1);
  }
  return false;
}

function isCompoundSurnameName(value = "") {
  const text = String(value || "").trim();
  const compoundSurnames = "欧阳|司马|上官|诸葛|东方|夏侯|尉迟|公孙|慕容|司徒|令狐|皇甫|宇文|长孙|申屠|钟离|轩辕|呼延|南宫|西门|端木";
  return new RegExp(`^(?:${compoundSurnames})[\u4e00-\u9fa5]{1,2}$`).test(text);
}

function formatPerson(entry = {}) {
  return {
    id: entry.id || "",
    title: entry.title || "",
    role: getPersonRole(entry),
    companies: entry.personProfile?.currentCompanies || [],
    owner: entry.owner || ""
  };
}

function topCounts(counts = {}, limit = 20) {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, count]) => ({ key, count }));
}

async function readPersonEnrichmentJobSummary(postgresWikiStore) {
  const result = await postgresWikiStore.query(`
    SELECT status, COUNT(*)::int AS count
    FROM wiki_jobs
    WHERE job_type IN ('person-ceo-enrichment', 'person-enrichment')
    GROUP BY status
    ORDER BY status
  `).catch(() => null);
  const statusCounts = {};
  for (const row of result?.rows || []) statusCounts[row.status || "unknown"] = Number(row.count || 0);
  return {
    total: Object.values(statusCounts).reduce((sum, count) => sum + count, 0),
    statusCounts
  };
}
