import { readFile, stat, writeFile } from "node:fs/promises";

export async function readAuditCleanupPreview(store, options) {
  const cutoff = new Date(options.nowMs - options.maxAgeMs).toISOString();
  const database = await store.readAuditCleanupPreview({ cutoff, maxEvents: options.maxEvents });
  return {
    database,
    file: await readAuditFilePreview(options)
  };
}

export async function cleanupAudit(store, options) {
  const cutoff = new Date(options.nowMs - options.maxAgeMs).toISOString();
  const database = await store.cleanupAuditEvents({ cutoff, maxEvents: options.maxEvents });
  return {
    databaseEvents: Number(database.events || 0),
    file: await rewriteAuditFile(options)
  };
}

async function readAuditFilePreview(options) {
  const fileStats = await stat(options.auditFile).catch(() => null);
  if (!fileStats?.isFile?.()) return { exists: false, events: 0, bytes: 0 };
  const records = await readAuditFileRecords(options.auditFile);
  const kept = filterRetainedAuditRecords(records, options);
  return {
    exists: true,
    events: records.length - kept.length,
    bytes: fileStats.size,
    retainedEvents: kept.length
  };
}

async function rewriteAuditFile(options) {
  const records = await readAuditFileRecords(options.auditFile).catch(() => []);
  if (!records.length) return { exists: false, removedEvents: 0, retainedEvents: 0 };
  const retained = filterRetainedAuditRecords(records, options);
  if (retained.length === records.length) return { exists: true, removedEvents: 0, retainedEvents: retained.length };
  await writeFile(options.auditFile, retained.map((record) => record.line).join("\n") + (retained.length ? "\n" : ""), "utf8");
  return { exists: true, removedEvents: records.length - retained.length, retainedEvents: retained.length };
}

async function readAuditFileRecords(filePath) {
  const text = await readFile(filePath, "utf8");
  return text.split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line, index) => ({ line, index, eventAt: parseAuditLineTime(line) }));
}

function filterRetainedAuditRecords(records, options) {
  const cutoffMs = options.nowMs - options.maxAgeMs;
  return records
    .slice()
    .sort((a, b) => b.index - a.index)
    .filter((record, index) => {
      const freshEnough = !Number.isFinite(record.eventAt) || record.eventAt >= cutoffMs;
      return freshEnough && index < options.maxEvents;
    })
    .sort((a, b) => a.index - b.index);
}

function parseAuditLineTime(line) {
  try {
    const event = JSON.parse(line);
    const ms = Date.parse(event.at || event.event_at || "");
    return Number.isFinite(ms) ? ms : NaN;
  } catch {
    return NaN;
  }
}
