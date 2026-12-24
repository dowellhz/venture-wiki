"use strict";

const { Result } = require("../shared/result.js");
const {
  TECHNOLOGY_TYPES,
  buildStableId,
  isReportItemCompositionAllowed,
  normalizeClaim,
  normalizeCoverage,
  normalizeIdentity,
  normalizeReportSections,
  normalizeSource
} = require("./meeting-sum-contract.js");
const {
  buildDocumentAnalysisMessages,
  buildDocumentCoverageAuditMessages,
  buildReportSynthesisMessages,
  buildResearchAnalysisMessages
} = require("./meeting-sum-prompt-service.js");
const {
  buildMeetingSumRequestParseMessages
} = require("./meeting-sum-request-parse-prompt.js");

const MAX_MODEL_PAGE_CHARS = 36000;
const MAX_MODEL_BATCHES = 8;

function createMeetingSumModelService({
  structuredJsonModelService,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof structuredJsonModelService?.generateJson !== "function") {
    throw new Error("meeting-sum structuredJsonModelService.generateJson is required");
  }

  async function parseRequest(request = {}, context = {}) {
    const instructions = String(
      request.instructions
      || (request.focusTopics?.length === 1 ? request.focusTopics[0] : "")
    ).trim();
    if (!instructions) return Result.ok({ request });
    let generated = await generateParsedRequest(instructions, false, context);
    if (!generated.ok) return generated;
    let parsed = normalizeParsedRequest(generated.value);
    if (!hasParsedSubject(parsed)) {
      generated = await generateParsedRequest(instructions, true, context);
      if (!generated.ok) return generated;
      parsed = normalizeParsedRequest(generated.value);
    }
    return Result.ok({
      request: {
        ...request,
        requestedCompanyName: request.requestedCompanyName || parsed.companyName,
        focusTopics: uniqueStrings([...(request.focusTopics || []), ...parsed.focusTopics]),
        knownFacts: uniqueStrings([...(request.knownFacts || []), ...parsed.knownFacts])
      }
    });
  }

  async function generateParsedRequest(instructions, repairEmpty, context) {
    return structuredJsonModelService.generateJson({
      label: "Meeting Sum 研究指令解析",
      operation: repairEmpty ? "meeting_sum_request_parse_empty_repair" : "meeting_sum_request_parse",
      checkpointVersion: "meeting-sum-request-parse-v1",
      messages: buildMeetingSumRequestParseMessages(instructions, { repairEmpty }),
      auditMeta: { repairEmpty },
      maxTokens: 1600
    }, context);
  }

  async function analyzeDocument({
    request = {},
    document = {},
    materialDigest = {}
  } = {}, context = {}) {
    const batches = batchPages(document.pages, MAX_MODEL_PAGE_CHARS).slice(0, MAX_MODEL_BATCHES);
    if (!batches.length) return Result.fail("会议 PDF 没有可分析正文");
    const outputs = [];
    const coverageAudit = {
      attemptedBatches: batches.length,
      completedBatches: 0,
      failures: []
    };
    for (const [index, pages] of batches.entries()) {
      const generated = await structuredJsonModelService.generateJson({
        label: "Meeting Sum PDF 事实抽取",
        operation: "meeting_sum_document_analysis",
        checkpointVersion: "meeting-sum-document-analysis-v1",
        messages: buildDocumentAnalysisMessages({
          request,
          pages,
          digestItems: selectDigestItemsForPages(materialDigest.items, pages),
          sourceId: document.source?.id || document.id
        }),
        auditMeta: { requestId: request.requestId, batch: index + 1, batches: batches.length },
        maxTokens: 10000
      }, context);
      if (!generated.ok) return Result.fail(generated.error || "会议 PDF 事实抽取失败");
      const firstPass = generated.value || {};
      outputs.push(firstPass);
      const audited = await structuredJsonModelService.generateJson({
        label: "Meeting Sum PDF 覆盖审计",
        operation: "meeting_sum_document_coverage_audit",
        checkpointVersion: "meeting-sum-document-coverage-audit-v1",
        messages: buildDocumentCoverageAuditMessages({
          request,
          pages,
          digestItems: selectDigestItemsForPages(materialDigest.items, pages),
          sourceId: document.source?.id || document.id,
          extracted: firstPass
        }),
        auditMeta: { requestId: request.requestId, batch: index + 1, batches: batches.length },
        maxTokens: 10000
      }, context);
      if (audited.ok) {
        outputs.push(audited.value || {});
        coverageAudit.completedBatches += 1;
      } else if (context.signal?.aborted) {
        return Result.fail(audited.error || "会议 PDF 覆盖审计已取消");
      } else {
        coverageAudit.failures.push({
          batch: index + 1,
          error: audited.error || "会议 PDF 覆盖审计失败"
        });
      }
    }
    const identity = selectIdentity(outputs.map((item) => normalizeIdentity(item.identity)), request);
    const claims = dedupeClaims(outputs.flatMap((item) => normalizeDocumentClaims(
      item.claims,
      document.source?.id || document.id,
      identity,
      now
    )));
    return Result.ok({
      analysis: {
        identity,
        claims,
        technologies: mergeTechnologies(outputs.flatMap((item) => item.technologies || []), claims),
        coverage: mergeCoverage(outputs.flatMap((item) => item.coverage || [])),
        modelBatches: batches.length,
        coverageAudit
      }
    });
  }

  async function analyzeResearch({
    identity = {},
    materialClaims = [],
    technologies = [],
    pages = []
  } = {}, context = {}) {
    const usablePages = pages.filter((page) => page.bodyAvailable !== false && String(page.text || "").trim());
    const batches = batchPages(usablePages, MAX_MODEL_PAGE_CHARS).slice(0, MAX_MODEL_BATCHES);
    if (!batches.length) {
      return Result.ok({ analysis: { sources: pages.map((page) => normalizeSource(page, { now })), claims: [] } });
    }
    const outputs = [];
    for (const [index, batch] of batches.entries()) {
      const generated = await structuredJsonModelService.generateJson({
        label: "Meeting Sum 外部资料审校",
        operation: "meeting_sum_research_analysis",
        checkpointVersion: "meeting-sum-research-analysis-v1",
        messages: buildResearchAnalysisMessages({
          identity,
          materialClaims,
          technologies,
          pages: batch
        }),
        auditMeta: { companyName: identity.canonicalName, batch: index + 1, batches: batches.length },
        maxTokens: 10000
      }, context);
      if (!generated.ok) return Result.fail(generated.error || "外部资料审校失败");
      outputs.push(generated.value || {});
    }
    return Result.ok(normalizeResearchAnalysis({ identity, pages, outputs, now }));
  }

  async function synthesizeReport({ identity = {}, claims = [], coverage = [] } = {}, context = {}) {
    const generated = await structuredJsonModelService.generateJson({
      label: "Meeting Sum 公司概要生成",
      operation: "meeting_sum_report_synthesis",
      checkpointVersion: "meeting-sum-report-synthesis-v1",
      messages: buildReportSynthesisMessages({ identity, claims, coverage }),
      auditMeta: { companyName: identity.canonicalName, claimCount: claims.length },
      maxTokens: 12000
    }, context);
    if (!generated.ok) return Result.fail(generated.error || "公司概要生成失败");
    return Result.ok({ sections: validateSynthesizedSections(generated.value?.sections || generated.value, claims) });
  }

  return { analyzeDocument, analyzeResearch, parseRequest, synthesizeReport };
}

function normalizeParsedRequest(value = {}) {
  return {
    companyName: String(value.companyName || "").replace(/\s+/g, " ").trim().slice(0, 120),
    focusTopics: uniqueStrings(value.focusTopics).slice(0, 12),
    knownFacts: uniqueStrings(value.knownFacts).slice(0, 12)
  };
}

function hasParsedSubject(value = {}) {
  return Boolean(value.companyName || value.focusTopics?.length || value.knownFacts?.length);
}

function normalizeResearchAnalysis({ identity, pages, outputs, now }) {
  const pageById = new Map(pages.map((page) => [String(page.id || ""), page]));
  const assessments = new Map(outputs.flatMap((item) => item.sourceAssessments || [])
    .map((item) => [String(item?.sourceId || ""), item]));
  const sources = pages.map((page) => {
    const assessment = assessments.get(String(page.id || "")) || {};
    return normalizeSource({
      ...page,
      sourceType: assessment.sourceType || page.sourceType,
      publisherIdentity: assessment.publisherIdentity || page.publisherIdentity,
      matchedEntity: assessment.matchedEntity || page.matchedEntity,
      independenceKey: assessment.independenceKey || page.independenceKey,
      relationToTarget: assessment.relationToTarget || page.relationToTarget,
      entityDecision: assessment.entityDecision || "unknown",
      authoritativeFor: assessment.authoritativeFor
    }, { now });
  });
  const acceptedSourceIds = new Set(sources
    .filter((source) => source.entityDecision === "accepted" && source.bodyAvailable)
    .map((source) => source.id));
  const claims = dedupeClaims(outputs.flatMap((item) => item.claims || []).map((claim, index) => {
    const sourceId = String(claim?.sourceId || "");
    if (!acceptedSourceIds.has(sourceId) || !pageById.has(sourceId)) return null;
    return normalizeClaim({
      ...claim,
      subjectId: claim?.subjectId || claim?.peerCompany || identity.canonicalName,
      claimType: isIndependentSource(sources.find((source) => source.id === sourceId))
        ? "externally_supported"
        : "reported",
      sourceRefs: [sourceId]
    }, {
      fallbackId: buildStableId("meeting_sum_web_claim", [sourceId, claim?.domain, claim?.metric, claim?.text, index]),
      now
    });
  }).filter(Boolean));
  return {
    analysis: {
      identity: resolveResearchIdentity(identity, outputs, acceptedSourceIds),
      sources,
      claims,
      rejectedSourceIds: sources.filter((source) => source.entityDecision === "rejected").map((source) => source.id),
      withheldSourceIds: sources.filter((source) => source.entityDecision === "unknown").map((source) => source.id)
    }
  };
}

function resolveResearchIdentity(current, outputs, acceptedSourceIds) {
  const candidates = outputs.map((output) => output.identityResolution)
    .filter(Boolean)
    .map((candidate) => ({
      candidate: normalizeIdentity(candidate),
      sourceIds: uniqueStrings(candidate.sourceIds).filter((id) => acceptedSourceIds.has(id))
    }))
    .filter(({ candidate, sourceIds }) => (
      candidate.canonicalName
      && !candidate.ambiguous
      && candidate.confidence >= 0.7
      && sourceIds.length
    ))
    .sort((left, right) => right.candidate.confidence - left.candidate.confidence);
  if (!candidates.length) return current;
  const resolved = candidates[0].candidate;
  return normalizeIdentity({
    ...current,
    ...resolved,
    aliases: uniqueStrings([...(current.aliases || []), ...(resolved.aliases || [])]),
    candidateNames: uniqueStrings([...(current.candidateNames || []), ...(resolved.candidateNames || [])]),
    ambiguous: false
  });
}

function normalizeDocumentClaims(values, sourceId, identity, now) {
  return (Array.isArray(values) ? values : []).map((claim, index) => normalizeClaim({
    ...claim,
    subjectId: identity.canonicalName,
    claimType: "reported",
    verificationStatus: "unverified",
    sourceRefs: [sourceId]
  }, {
    fallbackId: buildStableId("meeting_sum_pdf_claim", [sourceId, claim?.page, claim?.domain, claim?.metric, claim?.text, index]),
    now
  })).filter((claim) => claim.text && claim.page);
}

function selectIdentity(values, request = {}) {
  const requested = normalizeKey(request.requestedCompanyName);
  const candidates = values.filter((item) => item.canonicalName);
  if (!candidates.length) return normalizeIdentity({
    canonicalName: request.requestedCompanyName,
    confidence: request.requestedCompanyName ? 0.45 : 0,
    ambiguous: true,
    rationale: "PDF 模型未解析出可靠公司主体。"
  });
  const exact = candidates.filter((item) => [item.canonicalName, item.legalName, ...item.aliases]
    .some((name) => requested && normalizeKey(name) === requested));
  const pool = exact.length ? exact : candidates;
  return pool.sort((left, right) => right.confidence - left.confidence)[0];
}

function mergeTechnologies(values, claims) {
  const claimIds = new Set(claims.map((claim) => claim.id));
  const byName = new Map();
  for (const item of Array.isArray(values) ? values : []) {
    const name = String(item?.name || item?.technology || item || "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    const key = normalizeKey(name);
    const normalized = {
      key: String(item?.key || key).trim(),
      name,
      aliases: uniqueStrings(item?.aliases),
      technologyType: TECHNOLOGY_TYPES.includes(item?.technologyType) ? item.technologyType : "",
      comparisonTargets: uniqueStrings(item?.comparisonTargets),
      claimIds: uniqueStrings(item?.claimIds).filter((id) => claimIds.has(id))
    };
    const current = byName.get(key);
    byName.set(key, current ? {
      ...current,
      aliases: uniqueStrings([...current.aliases, ...normalized.aliases]),
      technologyType: current.technologyType || normalized.technologyType,
      comparisonTargets: uniqueStrings([
        ...current.comparisonTargets,
        ...normalized.comparisonTargets
      ]),
      claimIds: uniqueStrings([...current.claimIds, ...normalized.claimIds])
    } : normalized);
  }
  return [...byName.values()];
}

function mergeCoverage(values) {
  const byDomain = new Map();
  for (const value of Array.isArray(values) ? values : []) {
    const normalized = normalizeCoverage(value);
    if (!normalized.domain) continue;
    const current = byDomain.get(normalized.domain);
    if (!current || normalized.status === "covered") byDomain.set(normalized.domain, normalized);
  }
  return [...byDomain.values()];
}

function validateSynthesizedSections(value, claims) {
  const allowedClaims = new Set(claims.map((claim) => claim.id));
  const claimById = new Map(claims.map((claim) => [claim.id, claim]));
  const sections = normalizeReportSections(value);
  return Object.fromEntries(Object.entries(sections).map(([key, items]) => [
    key,
    items.map((item) => ({
      ...item,
      claimIds: item.claimIds.filter((id) => allowedClaims.has(id))
    })).filter((item) => (
      item.claimIds.length
      && item.claimIds.every((id) => item.kind !== "fact" || claimById.get(id)?.claimType !== "analysis")
      && isReportItemCompositionAllowed(key, item, claimById)
    ))
  ]));
}

function batchPages(values = [], maxChars = MAX_MODEL_PAGE_CHARS) {
  const batches = [];
  let current = [];
  let length = 0;
  for (const item of values) {
    const normalized = normalizeModelPage(item);
    if (!normalized.text) continue;
    if (current.length && length + normalized.text.length > maxChars) {
      batches.push(current);
      current = [];
      length = 0;
    }
    current.push(normalized);
    length += normalized.text.length;
  }
  if (current.length) batches.push(current);
  return batches;
}

function normalizeModelPage(value = {}) {
  return {
    id: String(value.id || ""),
    page: Number(value.page || 0) || null,
    title: String(value.title || ""),
    url: String(value.url || ""),
    publishedAt: String(value.publishedAt || ""),
    bodyAvailable: value.bodyAvailable !== false,
    text: String(value.text || value.rawText || value.markdown || "").trim().slice(0, MAX_MODEL_PAGE_CHARS)
  };
}

function selectDigestItemsForPages(values = [], pages = []) {
  const pageNumbers = new Set(pages.map((page) => Number(page?.page || 0)).filter(Boolean));
  return (Array.isArray(values) ? values : []).filter((item) => (
    pageNumbers.has(Number(item?.page || 0))
    && !item?.fallback
    && String(item?.text || "").trim()
  )).map((item) => ({
    page: Number(item.page),
    topic: String(item.topic || ""),
    kind: String(item.kind || ""),
    text: String(item.text || "")
  }));
}

function dedupeClaims(values = []) {
  return [...new Map(values.filter(Boolean).map((claim) => [
    [
      claim.subjectId,
      claim.domain,
      claim.metric,
      claim.value,
      claim.unit,
      claim.currency,
      claim.period,
      claim.text
    ].map((item) => String(item ?? "")).join("|"),
    claim
  ])).values()];
}

function isIndependentSource(source = {}) {
  return !["user_pdf", "company_official", "management_statement"].includes(source.sourceType);
}

function normalizeKey(value) {
  return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

function uniqueStrings(values = []) {
  const list = Array.isArray(values) ? values : [values];
  return [...new Set(list.map((item) => String(item || "").replace(/\s+/g, " ").trim()).filter(Boolean))];
}

module.exports = {
  MAX_MODEL_BATCHES,
  MAX_MODEL_PAGE_CHARS,
  batchPages,
  createMeetingSumModelService,
  validateSynthesizedSections
};
