"use strict";

const { isolateProspectusFactFindings } = require("./prospectus-finding-isolation-service.js");

function enforceBlockingFindingRemovals(markdown = "", findings = []) {
  let report = String(markdown || "");
  const enforcedCodes = [];
  for (const finding of Array.isArray(findings) ? findings : []) {
    if (!requiresExactRemoval(finding)) continue;
    const claim = normalizeComparableClaim(finding.reportClaim);
    if (claim.length < 8 || !containsComparableClaim(report, claim)) continue;
    const next = report.split("\n").map((line) => removeClaimSentences(line, claim)).join("\n");
    if (next !== report) enforcedCodes.push(String(finding.code || "fact_audit_finding"));
    report = next;
  }
  report = report.replace(/\n{3,}/gu, "\n\n").trim();
  const unresolvedCodes = (Array.isArray(findings) ? findings : [])
    .filter(requiresExactRemoval)
    .filter((finding) => {
      const claim = normalizeComparableClaim(finding.reportClaim);
      return claim.length >= 8 && containsComparableClaim(report, claim);
    })
    .map((finding) => String(finding.code || "fact_audit_finding"));
  return { report, enforcedCodes, unresolvedCodes };
}

function applyProspectusReportEdits(markdown = "", edits = [], findings = []) {
  let report = String(markdown || "");
  const allowedCodes = new Set((Array.isArray(findings) ? findings : []).map((finding) => String(finding.code || "fact_audit_finding")));
  const appliedCodes = [];
  for (const edit of Array.isArray(edits) ? edits : []) {
    const code = String(edit?.code || "").trim();
    const match = String(edit?.match || "");
    const replacement = String(edit?.replacement || "");
    if (!allowedCodes.has(code) || match.length < 4 || match.length > 3000 || replacement.length > 4000) continue;
    if (!report.includes(match) || match === replacement) continue;
    report = report.split(match).join(replacement);
    appliedCodes.push(code);
  }
  return {
    report: report.replace(/\n{3,}/gu, "\n\n").trim(),
    appliedCodes: Array.from(new Set(appliedCodes)),
    unresolvedCodes: Array.from(allowedCodes).filter((code) => !appliedCodes.includes(code))
  };
}

function applyProspectusFindingPatches(markdown = "", findings = []) {
  const edits = (Array.isArray(findings) ? findings : [])
    .filter((finding) => finding?.patch?.action === "replace")
    .map((finding) => ({
      code: String(finding.code || "fact_audit_finding"),
      match: finding.patch.match,
      replacement: finding.patch.replacement
    }));
  return applyProspectusReportEdits(markdown, edits, findings);
}

function removeProspectusPendingReferenceSections(markdown = "") {
  const lines = String(markdown || "").split("\n");
  const kept = [];
  let removedLevel = 0;
  for (const line of lines) {
    const heading = line.match(/^(#{1,6})\s*(.+?)\s*$/u);
    if (removedLevel && heading && heading[1].length <= removedLevel) removedLevel = 0;
    if (!removedLevel && heading && /^(?:待核验参考|待核验来源|待验证参考|待验证来源)$/u.test(heading[2])) {
      removedLevel = heading[1].length;
      continue;
    }
    if (!removedLevel) kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/gu, "\n\n").trim();
}

function removeProspectusMetadataPreamble(markdown = "") {
  const lines = String(markdown || "").split("\n");
  let index = 0;
  let removed = false;
  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) {
      if (!removed) break;
      index += 1;
      continue;
    }
    if (!/^>\s*(?:类型|公司|市场|文件版本|递表\/文件日期|资料截止|招股书页数|原始文件)\s*[：:]/u.test(line)) break;
    removed = true;
    index += 1;
  }
  return (removed ? lines.slice(index) : lines).join("\n").trim();
}

async function runFinalClaimIsolation({ initialState } = {}, deps = {}) {
  const state = initialState || {};
  const isolated = isolateProspectusFactFindings(
    state.analysisReport,
    state.factAudit,
    deps.isolationLimits
  );
  if (!isolated.ok) {
    reportClaimIsolation(deps, isolated, false);
    await deps.recordIsolation?.(isolated, false);
    return state;
  }
  const analysisReport = deps.transformReport(isolated.report);
  const structuralQuality = deps.inspectQuality(analysisReport);
  const factAudit = isolated.audit;
  const quality = deps.mergeAudit(structuralQuality, factAudit);
  const decision = deps.decideQuality?.({
    report: analysisReport,
    quality,
    factAudit,
    repairExhausted: true
  });
  const approvalBlocked = decision ? decision.approvalBlocked : !structuralQuality.ok;
  if (approvalBlocked) {
    const rejected = {
      ...isolated,
      reason: `隔离后仍存在发布阻断：${decision?.blockingFindings?.[0]?.message || structuralQuality.reason || "未知问题"}`
    };
    reportClaimIsolation(deps, rejected, false);
    await deps.recordIsolation?.(rejected, false);
    return state;
  }
  reportClaimIsolation(deps, isolated, true);
  await deps.recordIsolation?.(isolated, true);
  deps.reportQuality?.(quality);
  return {
    ...state,
    analysisReport,
    quality,
    factAudit,
    repairSucceeded: true,
    claimIsolation: {
      isolatedFindingCount: isolated.isolatedFindingCount,
      removedChars: isolated.removedChars,
      removedRatio: isolated.removedRatio
    }
  };
}

function reportClaimIsolation(deps, result, accepted) {
  deps.reportProgress?.({
    stage: "prospectus-claim-isolation",
    stageIndex: 4,
    status: accepted ? "success" : "warning",
    message: accepted ? "已隔离无法安全修正的局部事实主张。" : "剩余问题不满足局部隔离条件。",
    detail: accepted
      ? `隔离 ${result.isolatedFindingCount} 项，移除 ${result.removedChars} 字符；保留审计记录并继续统一发布判定。`
      : String(result.reason || "存在系统性或无法定位的事实问题"),
    monitor: {
      kind: "prospectus",
      activity: "claim_isolation",
      passed: accepted,
      isolatedFindingCount: result.isolatedFindingCount,
      systemicFindingCount: result.systemicFindingCount,
      unisolatableFindingCount: result.unisolatableFindingCount,
      removedChars: result.removedChars,
      removedRatio: result.removedRatio
    }
  });
}

function requiresExactRemoval(finding = {}) {
  const correction = String(finding.requiredCorrection || "");
  return ["anonymous_entity_mapping", "named_person_biography"].includes(finding.category)
    && /删除/u.test(correction)
    && Boolean(String(finding.reportClaim || "").trim());
}

function removeClaimSentences(line, comparableClaim) {
  const segments = String(line || "").match(/[^。！？；]+[。！？；]?/gu) || [];
  const kept = segments.filter((segment) => !containsComparableClaim(segment, comparableClaim));
  const value = kept.join("").trimEnd();
  return /^\s*(?:[-*+]|\d+[.)、])?\s*$/u.test(value) ? "" : value;
}

function containsComparableClaim(value, comparableClaim) {
  return normalizeComparableClaim(value).includes(comparableClaim);
}

function normalizeComparableClaim(value) {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, "");
}

module.exports = {
  applyProspectusFindingPatches,
  applyProspectusReportEdits,
  enforceBlockingFindingRemovals,
  removeProspectusMetadataPreamble,
  removeProspectusPendingReferenceSections,
  runFinalClaimIsolation,
  normalizeComparableClaim
};
