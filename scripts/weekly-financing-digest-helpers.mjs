import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export function shouldIncludeBackfill(parsedArgs = {}) {
  const explicit = [
    parsedArgs.includeBackfill,
    parsedArgs["include-backfill"],
    parsedArgs.includeManualBackfill,
    parsedArgs["include-manual-backfill"],
    parsedArgs.backfill
  ].find((value) => value !== undefined);
  if (explicit === undefined) return true;
  return !/^(?:0|false|no|off)$/i.test(String(explicit || "").trim());
}

export async function readJson(filePath, fallback) {
  try {
    const text = await readFile(filePath, "utf8");
    return text.trim() ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
}

export async function writeJson(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function printSummary({ outputDir: targetDir, events: allEvents, digest: builtDigest, researchResult: research, emailResult: email, writeStdout }) {
  const cn = allEvents.filter((event) => event.region === "CN").length;
  const overseas = allEvents.filter((event) => event.region === "OVERSEAS" || event.region === "US").length;
  writeStdout(`Weekly financing digest generated: ${targetDir}`);
  writeStdout(`window=${builtDigest.from}..${builtDigest.to} events=${allEvents.length} cn=${cn} overseas=${overseas}`);
  writeStdout(`email=${path.join(targetDir, "email.md")}`);
  writeStdout(`researchPrompt=${path.join(targetDir, "research-prompt.md")}`);
  if (research) {
    writeStdout(research.ok ? `research=ok thread=${research.threadId || ""}` : `research=skipped_or_failed ${research.error || ""}`);
  }
  if (email) {
    writeStdout(email.ok ? `email=sent recipients=${(email.recipients || []).length}` : `email=skipped_or_failed ${email.error || ""}`);
  }
}
