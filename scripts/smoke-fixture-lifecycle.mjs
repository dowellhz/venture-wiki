import fs from "node:fs/promises";
import retry from "../shared/retry.js";

const { withRetry } = retry;

export async function registerSmokeFixture(
  entryId,
  registryPath = process.env.WIKI_SMOKE_FIXTURE_REGISTRY,
  { appendFile = fs.appendFile } = {}
) {
  const id = String(entryId || "").trim();
  const path = String(registryPath || "").trim();
  if (!id || !path) return { ok: true, skipped: true };
  await appendFile(path, `${id}\n`, "utf8");
  return { ok: true, entryId: id };
}

export async function cleanupSmokeEntry(client, entryId, options = {}) {
  const id = String(entryId || "").trim();
  if (!id.startsWith("entry_smoke_")) throw new Error(`refusing to clean non-smoke entry: ${id || "missing id"}`);
  const remove = withRetry(async () => {
    const response = await client.post("/api/entries/delete", {
      data: {
        entryId: id,
        actor: "smoke-e2e-cleanup",
        reason: "remove disposable smoke fixture",
        responseMode: "compact"
      }
    });
    const payload = await parseResponse(response, "delete smoke entry");
    if (payload.ok === false && !isEntryMissing(payload)) {
      throw new Error(`delete smoke entry failed: ${payload.error || response.status()}`);
    }
    const detailResponse = await client.get(`/api/entries/detail?entryId=${encodeURIComponent(id)}&smokeCleanup=${Date.now()}`);
    const detail = await parseResponse(detailResponse, "verify smoke entry cleanup");
    if (!isEntryMissing(detail) || detail.entry) throw new Error(`smoke entry still exists after delete: ${id}`);
    return { ok: true, entryId: id, alreadyAbsent: payload.ok === false };
  }, {
    maxAttempts: options.maxAttempts || 3,
    baseDelayMs: options.baseDelayMs ?? 500,
    maxDelayMs: options.maxDelayMs || 2000,
    backoff: "linear",
    sleep: options.sleep
  });
  return remove();
}

export async function readRegisteredSmokeFixtureIds(
  registryPath = process.env.WIKI_SMOKE_FIXTURE_REGISTRY,
  { readFile = fs.readFile } = {}
) {
  const path = String(registryPath || "").trim();
  if (!path) return [];
  let content = "";
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  return [...new Set(content.split(/\r?\n/).map((value) => value.trim()).filter((id) => id.startsWith("entry_smoke_")))];
}

function isEntryMissing(payload) {
  return payload?.ok === false && payload.error === "Entry not found";
}

async function parseResponse(response, label) {
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`${label} returned non-JSON status=${response.status()}`);
  }
  if (response.status() === 404 && isEntryMissing(payload)) return payload;
  if (!response.ok()) throw new Error(`${label} failed: ${response.status()} ${payload.error || ""}`.trim());
  return payload;
}
