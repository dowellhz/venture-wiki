"use strict";

const {
  buildPersonResearchPlan
} = require("../research/person-research-plan-service.js");
const { buildPersonQueryPlan } = require("./person-ceo-public-pages.js");
const {
  buildCandidateFactsFromPages
} = require("./person-ceo-fact-extraction-service.js");
const { createEvidenceBundleArtifact } = require("../../research/evidence-bundle.js");
const {
  buildPersonTraceProgress,
  reportPersonProgress,
  summarizeEvidenceForProgress,
  summarizePagesForProgress,
  summarizeSkippedForProgress
} = require("./person-ceo-progress.js");

async function executePersonCeoResearchStages({
  publicEnrichmentService,
  factModel,
  personFactCleaner,
  appendAuditEvent,
  now,
  id,
  checkpoint,
  person,
  personName,
  personNames,
  company,
  companyName,
  companyAliases,
  role,
  context
} = {}) {
  let researchPlan = checkpoint.restoreArtifact("researchPlan", "planned");
  let queryPlan = checkpoint.restoreArtifact("queryPlan", "planned");
  if (!researchPlan || !queryPlan) {
    researchPlan = buildPersonResearchPlan({
      person, personName, company, companyName, companyAliases, role
    });
    queryPlan = buildPersonQueryPlan({
      personName, personNames, companyName, companyAliases, role
    }, researchPlan);
    await checkpoint.save("planned", { researchPlan, queryPlan });
  }
  const queries = queryPlan.map((item) => item.query);
  reportPersonProgress(context, {
    stage: "person-public-search",
    stageIndex: 2,
    status: "running",
    message: `正在检索「${personName} / ${companyName}」人物资料。`,
    detail: queries.slice(0, 3).join("；"),
    personId: person.id,
    personName,
    companyId: company.id,
    companyName,
    queryCount: queries.length
  });

  let publicInfo = checkpoint.restoreArtifact("publicInfo", "sources_collected");
  if (!publicInfo) {
    publicInfo = await publicEnrichmentService.collect({
      subject: `${personNames.join(" ")} ${companyName || companyAliases[0]}`,
      queryPlan,
      researchPlan,
      personName,
      personNames,
      companyAliases,
      context: {
        ...context,
        searchCheckpoint: { run: checkpoint.runSearchUnit }
      }
    });
    await checkpoint.save("sources_collected", { publicInfo });
  }
  const publicPages = Array.isArray(publicInfo.pages) ? publicInfo.pages : [];
  const executedRounds = Array.isArray(publicInfo.rounds) ? publicInfo.rounds : [];
  const executedQueries = executedRounds.flatMap((round) => round.queries || []);
  const executedQueryCount = executedRounds.reduce(
    (sum, round) => sum + Number(round.queryCount || 0),
    0
  );
  const executedResearchPlan = {
    ...researchPlan,
    coverage: publicInfo.coverage || {},
    rounds: executedRounds
  };
  reportSearchProgress({
    context,
    person,
    company,
    personName,
    companyName,
    publicPages,
    publicInfo,
    executedQueryCount
  });

  const usablePages = Array.isArray(publicInfo.usablePages) ? publicInfo.usablePages : [];
  let evidenceArtifact = checkpoint.restoreArtifact("evidenceArtifact", "evidence_normalized");
  if (!evidenceArtifact) {
    const checkpointState = checkpoint.current();
    evidenceArtifact = createEvidenceBundleArtifact({
      inputRevision: checkpointState.inputRevision,
      collectedAt: checkpointState.createdAt,
      subject: { kind: "person", id: person.id || undefined, name: personName },
      provenance: {
        producer: "person-ceo-enrichment",
        strategy: "cn-chromium-search",
        providers: ["chromium-search"],
        designVersion: checkpointState.designVersion,
        promptVersion: checkpointState.promptVersion,
        modelRevision: checkpointState.modelRevision
      },
      sources: publicPages,
      completeness: {
        status: usablePages.length ? "collected" : (publicPages.length ? "partial" : "empty"),
        gaps: usablePages.length ? [] : ["未获得可用于人物事实抽取的公开页面"]
      },
      budget: { searchCalls: executedQueryCount }
    });
    await checkpoint.save("evidence_normalized", { evidenceArtifact });
  }
  let candidateResult = checkpoint.restoreArtifact("candidateResult", "facts_extracted");
  if (!candidateResult) {
    candidateResult = await buildCandidateFactsFromPages({
      factModel,
      person,
      personName,
      personNames,
      company,
      companyAliases,
      pages: usablePages,
      personFactCleaner,
      appendAuditEvent,
      context,
      now,
      id
    });
    await checkpoint.save("facts_extracted", { candidateResult });
  }
  reportFactProgress({
    context, person, company, personName, companyName, candidateResult
  });
  return {
    publicInfo,
    publicPages,
    executedRounds,
    executedQueries,
    executedQueryCount,
    executedResearchPlan,
    usablePages,
    candidateResult,
    evidenceBundle: evidenceArtifact.bundle,
    evidenceArtifactRef: evidenceArtifact.artifactRef
  };
}

function reportSearchProgress({
  context, person, company, personName, companyName,
  publicPages, publicInfo, executedQueryCount
}) {
  reportPersonProgress(context, buildPersonTraceProgress({
    stage: "person-public-search-completed",
    stageIndex: 3,
    status: "running",
    message: `公开检索完成，命中 ${publicPages.length} 个候选页面。`,
    detail: pageProgressDetail(publicPages),
    personId: person.id,
    personName,
    companyId: company.id,
    companyName,
    queryCount: executedQueryCount,
    pageCount: publicPages.length,
    sourcePages: summarizePagesForProgress(publicPages)
  }));
  const usablePages = Array.isArray(publicInfo.usablePages) ? publicInfo.usablePages : [];
  reportPersonProgress(context, buildPersonTraceProgress({
    stage: "person-source-filtered",
    stageIndex: 4,
    status: "running",
    message: `筛选出 ${usablePages.length} 个与人物和公司同时匹配的页面。`,
    detail: pageProgressDetail(usablePages),
    personId: person.id,
    personName,
    companyId: company.id,
    companyName,
    pageCount: publicPages.length,
    usablePageCount: usablePages.length,
    sourcePages: summarizePagesForProgress(usablePages)
  }));
}

function reportFactProgress({
  context, person, company, personName, companyName, candidateResult
}) {
  const detail = {
    personId: person.id,
    personName,
    companyId: company.id,
    companyName,
    evidenceCount: candidateResult.evidence.length,
    factCount: candidateResult.facts.length,
    skippedCount: candidateResult.skipped.length,
    conflictedCount: candidateResult.conflicted.length
  };
  reportPersonProgress(context, buildPersonTraceProgress({
    ...detail,
    stage: "person-facts-generated",
    stageIndex: 5,
    status: "running",
    message: `生成 ${candidateResult.facts.length} 条候选事实和 ${candidateResult.evidence.length} 条证据。`,
    evidence: summarizeEvidenceForProgress(candidateResult.evidence),
    skipped: summarizeSkippedForProgress(candidateResult.skipped)
  }));
  reportPersonProgress(context, buildPersonTraceProgress({
    ...detail,
    stage: "person-facts-verified",
    stageIndex: 6,
    status: "running",
    message: `校验后保留 ${candidateResult.facts.length} 条事实。`
  }));
}

function pageProgressDetail(pages = []) {
  return summarizePagesForProgress(pages)
    .map((page) => page.title || page.url)
    .filter(Boolean)
    .slice(0, 5)
    .join("；");
}

module.exports = {
  executePersonCeoResearchStages
};
