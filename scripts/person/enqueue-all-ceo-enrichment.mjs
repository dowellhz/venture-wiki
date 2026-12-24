import { createRequire } from "node:module";

import cliOutput from "../../shared/cli-output.js";
const { writeStdout } = cliOutput;

const require = createRequire(import.meta.url);
const { loadEnvFile } = require("../../shared/runtime-config.js");
const {
  createPostgresPersonEnrichmentEnqueueDataAccess
} = require("../../storage/data-access/postgres-runtime-data-access.js");
const { createPersistentJobStore } = require("../../storage/jobs/job-store.js");
const { createJobManager } = require("../../storage/jobs/job-manager.js");
const { generateCompanyAliases, normalizeCompanyAliases } = require("../../shared-company/company-alias-utils.js");

const dryRun = process.argv.includes("--dry-run");

await loadEnvFile(".env");

const personDataAccess = createPostgresPersonEnrichmentEnqueueDataAccess({ appendAuditEvent: async () => {} });
const appendAuditEvent = async (event, detail = {}) => {
  await personDataAccess.recordAuditEvent?.({
    at: new Date().toISOString(),
    event,
    ...detail
  }).catch(() => {});
};

const persistentJobStore = createPersistentJobStore({
  getPostgresWikiStore: () => personDataAccess,
  backend: "postgres"
});

const { enqueuePersistedJob } = createJobManager({
  id: (prefix = "job") => `${prefix}_${Date.now()}`,
  appendAuditEvent,
  jobStore: persistentJobStore
});

try {
  const [companyEntries, personEntries] = await Promise.all([
    personDataAccess.readEntriesByType("公司"),
    personDataAccess.readEntriesByType("人物")
  ]);
  const entries = [...companyEntries, ...personEntries];
  const companies = new Map(entries.filter((entry) => entry?.type === "公司").map((entry) => [entry.id, entry]));
  const candidateResult = buildCeoCandidates(entries, companies);
  const candidates = candidateResult.candidates;
  const submitted = [];
  const duplicates = [];
  const failed = [];

  if (!dryRun) {
    for (const item of candidates) {
      try {
        const result = await enqueuePersistedJob(item.jobId, {
          type: "person-ceo-enrichment",
          payload: item.payload
        });
        const record = {
          jobId: item.jobId,
          personId: item.payload.personId,
          personName: item.payload.personName,
          companyId: item.payload.companyId,
          companyName: item.payload.companyName,
          status: result?.status || "",
          duplicate: Boolean(result?.duplicate)
        };
        if (result?.duplicate) duplicates.push(record);
        else submitted.push(record);
      } catch (error) {
        failed.push({
          jobId: item.jobId,
          personId: item.payload.personId,
          personName: item.payload.personName,
          companyId: item.payload.companyId,
          companyName: item.payload.companyName,
          error: error.message || String(error)
        });
      }
    }
    await appendAuditEvent("person.ceo_enrichment.bulk_enqueued", {
      actor: "批量 CEO enrich",
      candidateCount: candidates.length,
      skippedInvalidNameCount: candidateResult.skippedInvalidNames.length,
      submittedCount: submitted.length,
      duplicateCount: duplicates.length,
      failedCount: failed.length
    });
  }

  writeStdout(JSON.stringify({
    ok: failed.length === 0,
    dryRun,
    candidateCount: candidates.length,
    skippedInvalidNameCount: candidateResult.skippedInvalidNames.length,
    submittedCount: submitted.length,
    duplicateCount: duplicates.length,
    failedCount: failed.length,
    skippedInvalidNameSample: candidateResult.skippedInvalidNames.slice(0, 20),
    sample: candidates.slice(0, 10).map((item) => ({
      personName: item.payload.personName,
      companyName: item.payload.companyName,
      role: item.payload.role,
      jobId: item.jobId
    })),
    failed
  }, null, 2));
} finally {
  await personDataAccess.close?.();
}

function buildCeoCandidates(entries = [], companies = new Map()) {
  const seen = new Set();
  const result = [];
  const skippedInvalidNames = [];
  for (const person of entries.filter((entry) => entry?.type === "人物")) {
    for (const relation of Array.isArray(person.personProfile?.companyRelations) ? person.personProfile.companyRelations : []) {
      const companyId = String(relation.companyEntryId || relation.companyId || "").trim();
      const company = companies.get(companyId);
      const companyName = company?.title || relation.companyName || "";
      const role = relation.role || person.personProfile?.currentTitle || "";
      if (!person.id || !person.title || !companyId || !companyName || !isCeoRole(role)) continue;
      if (hasInvalidSeedName(person.title)) {
        skippedInvalidNames.push({
          personId: person.id,
          personName: person.title,
          companyId,
          companyName,
          role
        });
        continue;
      }
      const jobId = buildPersonCeoEnrichmentJobId(person.id, companyId);
      if (seen.has(jobId)) continue;
      seen.add(jobId);
      result.push({
        jobId,
        payload: {
          personId: person.id,
          personName: person.title || "",
          companyId,
          companyName,
          companyAliases: buildCompanyAliases(company, relation),
          role: role || "CEO",
          mode: "ceo_profile_refresh",
          source: "bulk-ceo-enrichment"
        }
      });
    }
  }
  return {
    candidates: result.sort((a, b) => String(a.payload.personName || "").localeCompare(String(b.payload.personName || ""), "zh-Hans-CN")),
    skippedInvalidNames
  };
}

function buildCompanyAliases(company = {}, relation = {}) {
  return Array.from(new Set([
    company?.title,
    relation.companyName,
    ...(Array.isArray(relation.companyNames) ? relation.companyNames : []),
    ...(Array.isArray(relation.companyNameOptions) ? relation.companyNameOptions : []),
    ...(normalizeCompanyAliases(company?.companyAliases || "")),
    ...(normalizeCompanyAliases(company?.aliases || "")),
    ...(generateCompanyAliases(company || {}) || [])
  ].map((item) => String(item || "").trim()).filter(Boolean)));
}

function isCeoRole(value = "") {
  return /(CEO|首席执行官|创始人|董事长|总经理|Founder|Chief Executive|CTO|CFO|COO|CMO|CPO|CSO|首席技术官|首席财务官|首席运营官|首席营销官|首席产品官|首席战略官|首席科学家|技术负责人|研发负责人|产品负责人|科学家)/i.test(String(value || ""));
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

function buildPersonCeoEnrichmentJobId(personId = "", companyId = "") {
  return `job_person_enrich_${safeJobIdPart(personId)}_${safeJobIdPart(companyId)}`;
}

function safeJobIdPart(value = "") {
  return String(value || "unknown").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "unknown";
}
