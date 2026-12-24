#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";

const { writeJson, writeStderr } = cliOutput;
const { getRawFeishuConnections, loadEnvFile } = runtimeConfig;

export async function runFeishuWebhookLoopbackSmoke({
  baseUrl = "http://127.0.0.1:1234",
  verificationToken = "",
  fetchImpl = globalThis.fetch,
  now = () => Date.now()
} = {}) {
  const url = new URL("/api/connectors/feishu/webhook", normalizeLoopbackBaseUrl(baseUrl));
  const token = String(verificationToken || "").trim();
  if (!token) throw new Error("configured Feishu verification token is required");
  const messageId = `smoke_loopback_${now()}`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      token,
      header: { event_type: "im.message.receive_v1" },
      event: {
        sender: { sender_id: { open_id: "smoke-loopback" }, sender_type: "user" },
        message: {
          message_id: messageId,
          chat_id: "smoke-loopback",
          message_type: "text",
          content: JSON.stringify({ text: "调通测试" })
        }
      }
    }),
    signal: AbortSignal.timeout(10000)
  });
  const payload = await readJsonResponse(response);
  if (!response.ok || payload.test !== true) {
    throw new Error(`Feishu loopback smoke failed: ${payload.error || response.status}`);
  }
  return {
    ok: true,
    gate: "feishu-webhook-loopback",
    status: response.status,
    messageId
  };
}

function normalizeLoopbackBaseUrl(value) {
  const url = new URL(String(value || "http://127.0.0.1:1234"));
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "::1"].includes(url.hostname)) {
    throw new Error("Feishu loopback smoke only accepts a local HTTP target");
  }
  return url.origin;
}

async function readJsonResponse(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Feishu loopback smoke returned non-JSON status=${response.status}`);
  }
}

async function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  await loadEnvFile(path.join(repoRoot, ".env"));
  const connection = getRawFeishuConnections().find((item) => (
    item.enabled === "1" && String(item.verificationToken || "").trim()
  ));
  writeJson(await runFeishuWebhookLoopbackSmoke({
    baseUrl: process.env.WIKI_SMOKE_LOOPBACK_URL || "http://127.0.0.1:1234",
    verificationToken: connection?.verificationToken || ""
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
