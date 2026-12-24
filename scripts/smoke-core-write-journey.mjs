#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import retry from "../shared/retry.js";
import {
  assertResponseOk,
  cleanupSmokeEntryWithAuthenticatedApi,
  createSmokeEntry,
  readJson,
  readSmokeOptions,
  withAuthenticatedApi,
  withAuthenticatedPage,
  withSmokeEntry
} from "./smoke-playwright-harness.mjs";

const { writeJson, writeStderr } = cliOutput;
const { withRetry } = retry;

export async function runCoreWriteJourney(gate, options = readSmokeOptions()) {
  if (gate === "entry-edit-version-journey") return runEntryEditVersion(options);
  if (gate === "qa-entry-question-journey") return runEntryQa(options);
  if (gate === "qa-model-stub-journey") return runQaModelStub(options);
  if (gate === "wiki-lint-remediation-journey") return runLintRemediation(options);
  if (gate === "feishu-webhook-question-flow") return runFeishuWebhook(options);
  throw new Error(`unknown core write journey: ${gate}`);
}

async function runQaModelStub(options) {
  return withAuthenticatedApi(options, async (client) => {
    const startedAt = Date.now();
    const payload = await readJson(await client.post("/api/model-test", {
      data: { role: "qa" }
    }), "QA model stub");
    const elapsedMs = Date.now() - startedAt;
    if (!String(payload.reply || "").trim()) throw new Error("QA model stub returned no reply");
    if (payload.role !== "qa") throw new Error("QA model stub used the wrong model role");
    if (elapsedMs > 5000) throw new Error(`QA model stub exceeded 5000ms: ${elapsedMs}ms`);
    return { ok: true, gate: "qa-model-stub-journey", engine: payload.engine || "", elapsedMs };
  });
}

async function runEntryEditVersion(options) {
  return withAuthenticatedPage(options, async (page, context) => withSmokeEntry(context.request, async (entry) => {
    await page.goto(`/?view=wiki&entry=${encodeURIComponent(entry.id)}&type=${encodeURIComponent(entry.type)}`);
    await page.locator(`[data-edit-entry="${entry.id}"]`).click();
    const updatedSummary = `${entry.summary} updated`;
    await page.locator("#entryEditSummaryInput").fill(updatedSummary);
    const saveResponsePromise = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && new URL(response.url()).pathname === "/api/entries/update"
    ));
    await page.locator(`[data-save-entry="${entry.id}"]`).click();
    await assertResponseOk(await saveResponsePromise, "entry update");
    await waitForPersistedEntry(context.request, entry.id, updatedSummary);
    await page.locator(`[data-entry-versions="${entry.id}"]`).click();
    await page.locator("[data-entry-version-view]").first().waitFor();
    const versions = await readJson(await context.request.get(`/api/entries/versions?entryId=${encodeURIComponent(entry.id)}`), "entry versions");
    if ((versions.versions || []).length < 2) throw new Error("entry edit did not create a second version");
    return { ok: true, gate: "entry-edit-version-journey", entryId: entry.id, versions: versions.versions.length };
  }, createSmokeEntry(), freshCleanupOptions(options)));
}

async function runEntryQa(options) {
  return withAuthenticatedPage(options, async (page, context) => withSmokeEntry(context.request, async (entry) => {
    await page.goto(`/?view=wiki&entry=${encodeURIComponent(entry.id)}&type=${encodeURIComponent(entry.type)}`);
    await page.locator(`[data-entry-qa-toggle="${entry.id}"]`).click();
    await page.locator(`[data-entry-qa-question="${entry.id}"]`).fill("这个条目叫什么名字？");
    await page.locator(`[data-entry-qa-form="${entry.id}"]`).evaluate((form) => form.requestSubmit());
    const answer = page.locator(".entry-qa-answer");
    await answer.waitFor();
    await page.waitForFunction(() => !document.querySelector(".entry-qa-submit")?.disabled, null, {
      timeout: Math.max(options.timeoutMs, 120000)
    });
    const text = (await answer.innerText()).trim();
    if (!text || /回答会显示/.test(text)) throw new Error("entry QA returned no answer");
    return { ok: true, gate: "qa-entry-question-journey", entryId: entry.id, answerChars: text.length };
  }, createSmokeEntry(), freshCleanupOptions(options)));
}

function freshCleanupOptions(options) {
  return {
    cleanupEntry: (entryId) => cleanupSmokeEntryWithAuthenticatedApi(options, entryId)
  };
}

async function runLintRemediation(options) {
  const longOptions = { ...options, timeoutMs: Math.max(options.timeoutMs, 120000) };
  return withAuthenticatedApi(longOptions, async (client) => withSmokeEntry(client, async (entry) => {
    const run = await readJson(await client.post("/api/wiki-lint/run", {
      data: { actor: "smoke-e2e", entryIds: [entry.id], autoApply: false, aiReview: false, skipFileSnapshot: true, categories: ["evidence"], ruleIds: ["missing-source"] }
    }), "wiki lint run");
    const status = await readJson(await client.get("/api/wiki-lint/status?findingsLimit=500"), "wiki lint status");
    const findings = (status.lintFindings || []).filter((item) => item.entryId === entry.id || item.targetId === entry.id);
    if (!run.ok || findings.length === 0) throw new Error("fixture produced no lint finding");
    const finding = findings.find((item) => (item.detail?.candidates || []).length) || findings[0];
    const candidate = finding.detail?.candidates?.[0];
    if (candidate) {
      await readJson(await client.post("/api/wiki-lint/apply", {
        data: { findingId: finding.id, candidateId: candidate.id, actor: "smoke-e2e" }
      }), "wiki lint apply");
    } else {
      await readJson(await client.post("/api/wiki-lint/remediation/prepare", {
        data: { findingId: finding.id, actor: "smoke-e2e" }
      }), "wiki lint remediation prepare");
    }
    return { ok: true, gate: "wiki-lint-remediation-journey", entryId: entry.id, findingId: finding.id };
  }));
}

export async function waitForPersistedEntry(client, entryId, expectedSummary, options = {}) {
  const read = withRetry(async () => {
    const detail = await readJson(
      await client.get(`/api/entries/detail?entryId=${encodeURIComponent(entryId)}&smokeRead=${Date.now()}`),
      "updated entry detail"
    );
    const actualId = String(detail.entry?.id || "");
    const actualSummary = String(detail.entry?.summary || "");
    if (actualId !== entryId || actualSummary !== expectedSummary) {
      throw new Error(
        `entry update is not visible: expected id=${entryId} summary=${JSON.stringify(expectedSummary)}, `
        + `got id=${actualId || "missing"} summary=${JSON.stringify(actualSummary)}`
      );
    }
    return detail.entry;
  }, {
    maxAttempts: options.maxAttempts || 5,
    baseDelayMs: options.baseDelayMs ?? 250,
    maxDelayMs: options.maxDelayMs || 1000,
    backoff: "linear"
  });
  return read();
}

async function runFeishuWebhook(options) {
  const token = String(process.env.WIKI_SMOKE_FEISHU_VERIFICATION_TOKEN || "").trim();
  if (!token) throw new Error("WIKI_SMOKE_FEISHU_VERIFICATION_TOKEN is required");
  return withAuthenticatedApi(options, async (client) => {
    const messageId = `smoke_${Date.now()}`;
    const payload = await readJson(await client.post("/api/connectors/feishu/webhook", {
      data: {
        token,
        header: { event_type: "im.message.receive_v1" },
        event: {
          sender: { sender_id: { open_id: "smoke-e2e" }, sender_type: "user" },
          message: { message_id: messageId, chat_id: "smoke-e2e", message_type: "text", content: JSON.stringify({ text: "调通测试" }) }
        }
      }
    }), "feishu webhook");
    if (payload.test !== true) throw new Error(`feishu webhook did not reach connection-test route: ${JSON.stringify(payload)}`);
    return { ok: true, gate: "feishu-webhook-question-flow", messageId };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const gateIndex = process.argv.indexOf("--gate");
  const gate = gateIndex >= 0 ? process.argv[gateIndex + 1] : "";
  runCoreWriteJourney(gate).then(writeJson).catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exitCode = 1;
  });
}
