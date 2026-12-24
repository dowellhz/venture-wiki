import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";

const STATE_READ_FALLBACK = "state.full_state_read_fallback";
const STATE_WRITE_FALLBACK = "state.full_state_write_fallback";

const { writeJson, writeStderr } = cliOutput;

export async function analyzeFullStateFallbackAudit(options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const parsedOptions = normalizeOptions(options, nowMs);
  const text = await fs.readFile(parsedOptions.file, "utf8").catch((error) => {
    if (error?.code === "ENOENT" && parsedOptions.allowMissing) return "";
    throw error;
  });
  return analyzeAuditText(text, parsedOptions);
}

export function analyzeAuditText(text = "", options = {}) {
  const normalizedOptions = Number.isFinite(options.sinceMs) && Number.isFinite(options.untilMs)
    ? options
    : normalizeOptions(options, Number.isFinite(options.nowMs) ? options.nowMs : Date.now());
  const result = createEmptyResult(normalizedOptions);
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    result.scannedLines += 1;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      result.invalidLines += 1;
      continue;
    }
    const eventTimeMs = parseEventTimeMs(event);
    if (!isWithinWindow(eventTimeMs, normalizedOptions)) continue;
    result.scannedEvents += 1;
    const type = String(event?.type || "");
    if (!type.includes("full_state")) continue;
    const scope = String(event?.detail?.scope || event?.scope || "");
    const at = String(event?.at || event?.time || event?.createdAt || event?.timestamp || "");
    result.fullStateEvents += 1;
    result.byType[type] = (result.byType[type] || 0) + 1;
    if (scope) result.byScope[scope] = (result.byScope[scope] || 0) + 1;
    if (type === STATE_READ_FALLBACK) result.stateReadFallback += 1;
    if (type === STATE_WRITE_FALLBACK) result.stateWriteFallback += 1;
    if (at && (!result.latestAt || at > result.latestAt)) result.latestAt = at;
  }
  result.ok = result.stateReadFallback === 0 && result.stateWriteFallback === 0;
  return result;
}

export function parseArgs(argv = [], env = process.env) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) args[key] = "1";
    else {
      args[key] = next;
      index += 1;
    }
  }
  const dataDir = env.WIKI_DATA_DIR ? path.resolve(env.WIKI_DATA_DIR) : path.join(process.cwd(), "data");
  const file = String(args.file || env.WIKI_AUDIT_FILE || path.join(dataDir, "audit-log.jsonl"));
  return {
    file,
    hours: parsePositiveNumber(args.hours || env.WIKI_FULL_STATE_AUDIT_HOURS, 24),
    since: String(args.since || env.WIKI_FULL_STATE_AUDIT_SINCE || "").trim(),
    until: String(args.until || env.WIKI_FULL_STATE_AUDIT_UNTIL || "").trim(),
    allowMissing: args["allow-missing"] === "1",
    failOnStateFallback: args["no-fail"] !== "1"
  };
}

function normalizeOptions(options = {}, nowMs = Date.now()) {
  const hours = parsePositiveNumber(options.hours, 24);
  const sinceMs = parseBoundaryTimeMs(options.since);
  const untilMs = parseBoundaryTimeMs(options.until);
  return {
    file: path.resolve(String(options.file || path.join(process.cwd(), "data/audit-log.jsonl"))),
    hours,
    since: options.since || "",
    until: options.until || "",
    sinceMs: Number.isFinite(sinceMs) ? sinceMs : nowMs - hours * 60 * 60 * 1000,
    untilMs: Number.isFinite(untilMs) ? untilMs : nowMs,
    allowMissing: options.allowMissing === true
  };
}

function createEmptyResult(options = {}) {
  return {
    ok: true,
    file: options.file || "",
    window: {
      since: new Date(options.sinceMs).toISOString(),
      until: new Date(options.untilMs).toISOString(),
      hours: options.hours
    },
    scannedLines: 0,
    invalidLines: 0,
    scannedEvents: 0,
    fullStateEvents: 0,
    stateReadFallback: 0,
    stateWriteFallback: 0,
    byType: {},
    byScope: {},
    latestAt: ""
  };
}

function isWithinWindow(eventTimeMs, options = {}) {
  if (!Number.isFinite(eventTimeMs)) return false;
  return eventTimeMs >= options.sinceMs && eventTimeMs <= options.untilMs;
}

function parseEventTimeMs(event = {}) {
  const value = event.at || event.time || event.createdAt || event.timestamp || "";
  const time = Date.parse(String(value || ""));
  return Number.isFinite(time) ? time : NaN;
}

function parseBoundaryTimeMs(value) {
  const text = String(value || "").trim();
  if (!text) return NaN;
  const time = Date.parse(text);
  return Number.isFinite(time) ? time : NaN;
}

function parsePositiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = await analyzeFullStateFallbackAudit(options);
  writeJson(result);
  if (options.failOnStateFallback && !result.ok) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
