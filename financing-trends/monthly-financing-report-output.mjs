export function buildFallbackManifest({ topic, result, window }) {
  return {
    reportKind: "monthly",
    topic,
    from: window.fromDate,
    to: window.toDate,
    eventIds: [],
    assessments: [],
    warnings: [result?.error || "主题分类失败"]
  };
}

export function buildReportRevisionInput({ input, id, variant, window, shouldRunResearch, shouldPublish }) {
  const revisions = (values) => (values || []).map((item) => ({
    id: item.id || "",
    updatedAt: item.updatedAt || ""
  }));
  return {
    id,
    variant,
    window,
    shouldRunResearch,
    shouldPublish,
    entries: revisions(input.entries),
    sources: revisions(input.sources),
    financingCandidates: revisions(input.financingRadar?.candidates),
    overseasCandidates: revisions(input.usCompanyRadar?.candidates),
    usCompanies: revisions(input.usCompanies)
  };
}

export function writePipelineSummary({ write, variant, outputDir, digest, researchResult, published, draft }) {
  write(`${variant} financing trend generated: ${outputDir}`);
  write(`window=${digest.from}..${digest.to} events=${digest.eventCount} disclosed=${digest.disclosedAmountCount}`);
  write(`prompt=${outputDir}/research-prompt.md`);
  if (draft) write(`draft=${draft.id}`);
  if (researchResult) {
    write(researchResult.ok
      ? `research=ok thread=${researchResult.threadId || ""}`
      : `research=retained ${researchResult.error || ""}`);
  }
  if (published) {
    write(`published=${published.id}`);
    write(`title=${published.title}`);
    write(`type=${published.type}`);
  }
}

export function oneYearBeforeDate(dateText = "") {
  const date = new Date(`${dateText}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return "";
  date.setUTCFullYear(date.getUTCFullYear() - 1);
  return date.toISOString().slice(0, 10);
}

export function resolveReportWindow(parsedArgs, normalizeDateWindow) {
  const to = String(parsedArgs.to || "").trim() || new Date().toISOString().slice(0, 10);
  const from = String(parsedArgs.from || "").trim() || oneYearBeforeDate(to);
  return normalizeDateWindow({ from, to });
}

export function buildTopicClassificationSummary(result = null, inputEvents = []) {
  const assessments = Array.isArray(result?.assessments) ? result.assessments : [];
  return {
    inputCount: inputEvents.length,
    selectedCount: Array.isArray(result?.events) ? result.events.length : 0,
    excludedCount: Math.max(0, inputEvents.length - (result?.events?.length || 0)),
    authoritativeCount: assessments.filter((item) => String(item.method || "").startsWith("authoritative") && item.included).length,
    structuredAiCount: assessments.filter((item) => item.method === "structured_ai" && item.included).length,
    uncertainCount: assessments.filter((item) => item.decision === "uncertain").length,
    warnings: Array.isArray(result?.warnings) ? result.warnings : [],
    classifiedAt: result?.classifiedAt || ""
  };
}

export function projectManifestMetadata(manifest = null) {
  if (!manifest) return null;
  return {
    id: manifest.id || "",
    revision: manifest.revision || "",
    topic: manifest.topic || "",
    reportKind: manifest.reportKind || "",
    selectedCount: Number(manifest.selectedCount || 0),
    uncertainCount: Number(manifest.uncertainCount || 0),
    generatedAt: manifest.generatedAt || ""
  };
}
