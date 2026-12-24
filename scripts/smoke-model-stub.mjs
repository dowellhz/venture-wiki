#!/usr/bin/env node

import http from "node:http";
import { fileURLToPath } from "node:url";

export function createSmokeModelResponse(body = {}) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const prompt = messages.map((item) => String(item?.content || "")).join("\n");
  const content = isCompanyDirectoryClassificationPrompt(prompt)
    ? createCompanyDirectoryClassificationResponse(prompt)
    : createQaResponse(prompt);
  return {
    id: "chatcmpl-smoke",
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: String(body.model || "smoke-deterministic"),
    choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
  };
}

function createQaResponse(prompt) {
  return {
    status: "enough",
    queries: [],
    answer: prompt.includes("这个条目叫什么名字")
      ? "这个条目的名称见当前知识库条目。[C1]"
      : "Smoke 模型已返回可控回答。[C1]",
    citations: [{ id: "C1" }]
  };
}

function isCompanyDirectoryClassificationPrompt(prompt) {
  return prompt.includes("你负责从允许分类中判断公司的主营业务分类")
    && prompt.includes("允许分类：");
}

function createCompanyDirectoryClassificationResponse(prompt) {
  const candidates = Array.from(prompt.matchAll(/^\d+\.\s+(.+?)\s+\/\s+(.+?)\s*$/gm), (match) => ({
    level1: match[1].trim(),
    level2: match[2].trim()
  }));
  const selected = candidates.find((candidate) => (
    candidate.level1 === "其他" && candidate.level2 === "未明确领域"
  )) || candidates[0];
  if (!selected) throw new Error("Smoke company classification prompt contains no allowed categories");
  return {
    categories: [{
      ...selected,
      confidence: 0.99,
      reason: "Smoke Fixture 为端到端测试公司，使用允许分类中的确定性测试结果"
    }],
    rejected: [],
    taxonomyGap: null
  };
}

export function createSmokeModelServer() {
  return http.createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/health") return sendJson(response, 200, { ok: true });
    if (request.method !== "POST" || !request.url?.endsWith("/chat/completions")) {
      return sendJson(response, 404, { error: "not found" });
    }
    try {
      const body = await readJsonBody(request);
      return sendJson(response, 200, createSmokeModelResponse(body));
    } catch (error) {
      return sendJson(response, 400, { error: error?.message || "invalid request" });
    }
  });
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch (error) { reject(error); }
    });
    request.on("error", reject);
  });
}

function sendJson(response, status, payload) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = new URL(process.env.WIKI_SMOKE_MODEL_STUB_URL || "http://127.0.0.1:18765");
  const server = createSmokeModelServer();
  server.listen(Number(url.port || 80), url.hostname);
  const close = () => server.close(() => process.exit(0));
  process.on("SIGTERM", close);
  process.on("SIGINT", close);
}
