"use strict";

const { buildApplyResult } = require("./wiki-lint-remediation-contract.js");
const {
  ensureCompanyBasicInfo,
  syncCompanyIntroBasicInfo
} = require("./wiki-lint-basic-info-patch-adapter.js");
const { resolvePatchOperationTarget } = require("./wiki-lint-patch-path-resolver.js");

function applyEntryPatchOperation(entry = {}, operation = {}) {
  const target = resolvePatchOperationTarget(operation);
  if (!target.ok) return { ok: false, error: target.error, changed: false };
  if (target.kind === "entryText") return applyTextOperation(entry, target.key, operation, target);
  if (target.kind === "sectionText") {
    entry.sections = entry.sections && typeof entry.sections === "object" ? entry.sections : {};
    return applyTextOperation(entry.sections, target.key, operation, target);
  }
  if (target.kind === "basicInfo") return applyBasicInfoOperation(entry, operation, target);
  return { ok: false, error: `Unsupported patch target kind: ${target.kind}`, changed: false };
}

function applyBasicInfoOperation(entry = {}, operation = {}, target = {}) {
  entry.sections = entry.sections && typeof entry.sections === "object" ? entry.sections : {};
  const basicInfo = ensureCompanyBasicInfo(entry);
  const result = applyTextOperation(basicInfo, target.key, {
    ...operation,
    before: operation.before || basicInfo[target.key] || entry.sections?.[target.sectionField] || ""
  }, target);
  if (!result.ok) return result;
  if (Object.hasOwn(entry.sections, target.sectionField)) delete entry.sections[target.sectionField];
  syncCompanyIntroBasicInfo(entry);
  return result;
}

function applyTextOperation(target, key, operation = {}, meta = {}) {
  const op = String(operation.op || "").trim();
  const before = String(operation.before || "").trim();
  const current = String(target[key] || "").trim();
  const after = String(operation.after || "").trim();
  if (!after) return { ok: false, error: "Patch after value is empty", changed: false };
  if (op === "set") {
    target[key] = after;
    return buildApplyResult(operation, meta, current, after, after, current !== after);
  }
  if (op === "replace") {
    if (before && normalizeText(current) !== normalizeText(before)) {
      return { ok: false, error: `Patch before mismatch: ${key}`, changed: false };
    }
    target[key] = after;
    return buildApplyResult(operation, meta, current, after, after, current !== after);
  }
  if (op === "append") {
    if (normalizeText(current).includes(normalizeText(after))) {
      return buildApplyResult(operation, meta, current, current, after, false);
    }
    const next = [current, after].filter(Boolean).join("\n\n");
    target[key] = next;
    return buildApplyResult(operation, meta, current, next, after, true);
  }
  return { ok: false, error: `Unsupported patch op: ${op}`, changed: false };
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, "");
}

module.exports = {
  applyEntryPatchOperation,
  applyTextOperation
};
