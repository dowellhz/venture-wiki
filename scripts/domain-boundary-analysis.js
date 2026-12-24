"use strict";

function analyzeDomainBoundaries({ dependencyObject = {}, manifest = {}, baseline = {}, today = new Date() } = {}) {
  const validationErrors = validateDomainBoundaryManifest(manifest);
  const roots = manifest.dependencyAudit?.roots || [];
  const rootSet = new Set(roots);
  const physicalDomains = manifest.physicalDomains || {};
  const logicalDomains = manifest.logicalDomains || {};
  const sharedKernelRoots = new Set(manifest.dependencyAudit?.sharedKernelRoots || []);
  const edges = [];

  for (const source of Object.keys(dependencyObject).sort()) {
    const sourceDomain = domainForFile(source, roots);
    if (!sourceDomain) continue;
    for (const target of [...(dependencyObject[source] || [])].sort()) {
      const targetDomain = domainForFile(target, roots);
      if (!targetDomain || sourceDomain === targetDomain) continue;
      const publicImport = isPublicImport(target, targetDomain, manifest);
      edges.push(Object.freeze({
        id: `${source} -> ${target}`,
        source,
        target,
        sourceDomain,
        targetDomain,
        sourceLogicalDomain: logicalOwner(sourceDomain, physicalDomains, sharedKernelRoots),
        targetLogicalDomain: logicalOwner(targetDomain, physicalDomains, sharedKernelRoots),
        publicImport
      }));
    }
  }

  const internalEdges = edges.filter((edge) => !edge.publicImport);
  const publicEdges = edges.filter((edge) => edge.publicImport);
  const actualInternal = internalEdges.map((edge) => edge.id).sort();
  const expectedInternal = [...(baseline.edges || [])].sort();
  const exceptions = validateExceptions(manifest.temporaryExceptions, today);
  const activeExceptionEdges = new Set(exceptions.active.map((item) => item.edge));
  const added = actualInternal.filter((edge) => !expectedInternal.includes(edge) && !activeExceptionEdges.has(edge));
  const removed = expectedInternal.filter((edge) => !actualInternal.includes(edge));
  const expiredExceptionEdges = exceptions.expired.map((item) => item.edge).sort();
  const unknownBaselineEdges = expectedInternal.filter((edge) => !parseEdgeId(edge));
  const unmappedRoots = roots.filter((root) => !rootSet.has(root) || (!physicalDomains[root] && !sharedKernelRoots.has(root)));
  const forbiddenPublicEdges = publicEdges.filter((edge) => !isAllowedPublicDependency(edge, {
    logicalDomains,
    physicalDomains
  }));
  const pairCounts = countDomainPairs(edges);
  const bidirectionalPairs = findBidirectionalPairs(pairCounts);
  const failures = [...validationErrors, ...validateInternalBaseline(baseline, today)];

  if (added.length) failures.push(formatDiff("new cross-domain internal imports are not allowed", added));
  if (removed.length) failures.push(formatDiff("removed imports must also shrink the baseline", removed));
  if (expiredExceptionEdges.length) failures.push(formatDiff("domain-boundary exceptions expired", expiredExceptionEdges));
  if (unknownBaselineEdges.length) failures.push(formatDiff("invalid baseline edge identifiers", unknownBaselineEdges));
  if (unmappedRoots.length) failures.push(formatDiff("dependency audit roots require domain ownership", unmappedRoots));
  if (forbiddenPublicEdges.length) {
    failures.push(formatDiff(
      "public imports violate the logical dependency direction",
      forbiddenPublicEdges.map((edge) => edge.id)
    ));
  }

  return Object.freeze({
    edges: Object.freeze(edges),
    internalEdges: Object.freeze(internalEdges),
    publicEdges: Object.freeze(publicEdges),
    pairCounts: Object.freeze(pairCounts),
    bidirectionalPairs: Object.freeze(bidirectionalPairs),
    added: Object.freeze(added),
    removed: Object.freeze(removed),
    expiredExceptionEdges: Object.freeze(expiredExceptionEdges),
    failures: Object.freeze(failures),
    metrics: Object.freeze({
      crossDomainEdges: edges.length,
      publicEntryEdges: publicEdges.length,
      internalBypassEdges: internalEdges.length,
      bidirectionalDomainPairs: bidirectionalPairs.length,
      publicEntryCoverage: edges.length ? publicEdges.length / edges.length : 1
    })
  });
}

function validateDomainBoundaryManifest(manifest = {}) {
  const failures = [];
  const logicalDomains = manifest.logicalDomains || {};
  const physicalDomains = manifest.physicalDomains || {};
  const logicalNames = Object.keys(logicalDomains);
  if (manifest.schemaVersion !== 1) failures.push("domain boundary manifest schemaVersion must be 1");
  if (logicalNames.length !== 10) failures.push(`domain boundary manifest requires 10 logical domains, found ${logicalNames.length}`);
  for (const [name, definition] of Object.entries(logicalDomains)) {
    if (!Array.isArray(definition.allowedDependencies)) {
      failures.push(`logical domain ${name} requires allowedDependencies`);
      continue;
    }
    for (const target of definition.allowedDependencies) {
      if (!logicalDomains[target]) failures.push(`logical domain ${name} references unknown dependency ${target}`);
    }
  }
  for (const [root, definition] of Object.entries(physicalDomains)) {
    if (!/^[a-z][a-z0-9-]*$/.test(root)) failures.push(`invalid physical domain root ${root}`);
    if (!logicalDomains[definition.logicalDomain]) {
      failures.push(`physical domain ${root} references unknown logical domain ${definition.logicalDomain || "(empty)"}`);
    }
    if (!Array.isArray(definition.publicEntrypoints)) {
      failures.push(`physical domain ${root} requires publicEntrypoints`);
    }
    if (definition.allowedPublicDependencies !== undefined && !Array.isArray(definition.allowedPublicDependencies)) {
      failures.push(`physical domain ${root} allowedPublicDependencies must be an array`);
    }
    for (const target of definition.allowedPublicDependencies || []) {
      if (!physicalDomains[target]) failures.push(`physical domain ${root} references unknown public dependency ${target}`);
      if (target === root) failures.push(`physical domain ${root} cannot declare itself as a public dependency`);
    }
  }
  const roots = manifest.dependencyAudit?.roots;
  if (!Array.isArray(roots) || !roots.length) failures.push("dependencyAudit.roots must be a non-empty array");
  if (Array.isArray(roots) && new Set(roots).size !== roots.length) failures.push("dependencyAudit.roots contains duplicates");
  if (!Array.isArray(manifest.temporaryExceptions)) failures.push("temporaryExceptions must be an array");
  return failures;
}

function domainForFile(file, roots) {
  return roots.find((root) => file.startsWith(`${root}/`)) || null;
}

function logicalOwner(root, physicalDomains, sharedKernelRoots) {
  if (sharedKernelRoots.has(root)) return "shared-kernel";
  return physicalDomains[root]?.logicalDomain || null;
}

function isPublicImport(target, targetDomain, manifest) {
  const definition = manifest.physicalDomains?.[targetDomain] || {};
  const relativeTarget = target.slice(targetDomain.length + 1);
  if ((definition.publicEntrypoints || []).includes(relativeTarget)) return true;
  const contractDirectories = manifest.dependencyAudit?.publicContractDirectories || [];
  return contractDirectories.some((directory) => relativeTarget.startsWith(`${directory}/`));
}

function isAllowedLogicalDependency(edge, logicalDomains) {
  const source = edge.sourceLogicalDomain;
  const target = edge.targetLogicalDomain;
  if (!source || !target) return false;
  if (source === target || target === "shared-kernel") return true;
  if (source === "shared-kernel") return false;
  return (logicalDomains[source]?.allowedDependencies || []).includes(target);
}

function isAllowedPublicDependency(edge, { logicalDomains, physicalDomains }) {
  if (isAllowedLogicalDependency(edge, logicalDomains)) return true;
  const allowedPhysicalTargets = physicalDomains[edge.sourceDomain]?.allowedPublicDependencies || [];
  return allowedPhysicalTargets.includes(edge.targetDomain);
}

function countDomainPairs(edges) {
  const counts = new Map();
  for (const edge of edges) {
    const key = `${edge.sourceDomain} -> ${edge.targetDomain}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([pair, count]) => Object.freeze({ pair, count }))
    .sort((left, right) => right.count - left.count || left.pair.localeCompare(right.pair));
}

function findBidirectionalPairs(pairCounts) {
  const counts = new Map(pairCounts.map((item) => [item.pair, item.count]));
  const pairs = [];
  for (const [pair, forward] of counts) {
    const [source, target] = pair.split(" -> ");
    const reverseKey = `${target} -> ${source}`;
    const reverse = counts.get(reverseKey);
    if (!reverse || source.localeCompare(target) >= 0) continue;
    pairs.push(Object.freeze({
      pair: `${source} <-> ${target}`,
      edges: forward + reverse,
      forward,
      reverse
    }));
  }
  return pairs.sort((left, right) => right.edges - left.edges || left.pair.localeCompare(right.pair));
}

function validateExceptions(values = [], today = new Date()) {
  const active = [];
  const expired = [];
  const now = new Date(today);
  for (const value of values || []) {
    if (!value?.edge || !value?.owner || !value?.reason || !value?.exitCondition || !value?.reviewBy) {
      expired.push({ edge: value?.edge || "invalid exception" });
      continue;
    }
    const reviewBy = new Date(`${value.reviewBy}T23:59:59.999Z`);
    if (Number.isNaN(reviewBy.getTime()) || reviewBy < now) expired.push(value);
    else active.push(value);
  }
  return { active, expired };
}

function validateInternalBaseline(baseline = {}, today = new Date()) {
  const edges = Array.isArray(baseline.edges) ? baseline.edges : [];
  if (!edges.length) return [];
  const required = ["owner", "reason", "createdAt", "reviewBy", "defaultExitBatch", "defaultExitCondition"];
  const failures = required
    .filter((field) => !String(baseline[field] || "").trim())
    .map((field) => `internal import baseline requires ${field}`);
  const createdAt = new Date(`${baseline.createdAt}T00:00:00.000Z`);
  const reviewBy = new Date(`${baseline.reviewBy}T23:59:59.999Z`);
  if (Number.isNaN(createdAt.getTime())) failures.push("internal import baseline createdAt is invalid");
  if (Number.isNaN(reviewBy.getTime())) failures.push("internal import baseline reviewBy is invalid");
  else if (reviewBy < new Date(today)) failures.push(`internal import baseline review expired: ${baseline.reviewBy}`);
  return failures;
}

function parseEdgeId(value) {
  if (typeof value !== "string") return null;
  const parts = value.split(" -> ");
  return parts.length === 2 && parts.every(Boolean) ? parts : null;
}

function formatDiff(label, values) {
  return `${label}:\n  ${values.join("\n  ")}`;
}

function formatDomainBoundarySummary(report) {
  const metrics = report.metrics;
  const percent = (metrics.publicEntryCoverage * 100).toFixed(1);
  return [
    `Domain boundary check ${report.failures.length ? "failed" : "passed"}: `
      + `${metrics.crossDomainEdges} cross-domain edges, ${metrics.publicEntryEdges} public-entry edges, `
      + `${metrics.internalBypassEdges} internal bypasses, ${metrics.bidirectionalDomainPairs} bidirectional pairs, `
      + `${percent}% public-entry coverage.`,
    ...report.bidirectionalPairs.slice(0, 10).map((item) => `  ${item.pair}: ${item.edges}`)
  ].join("\n");
}

module.exports = {
  analyzeDomainBoundaries,
  domainForFile,
  formatDomainBoundarySummary,
  isPublicImport,
  validateDomainBoundaryManifest
};
