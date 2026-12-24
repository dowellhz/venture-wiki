#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";
const { writeStdout, writeStderr } = cliOutput;

const require = createRequire(import.meta.url);
const { getRuntimeEnvValue, loadEnvFile, getModelConfig, getOpenDeepResearchConfig } = require("../shared/runtime-config.js");
const { createOpenDeepResearchClient } = require("../ai/open-deep-research-client.js");
const { buildIndustryResearchPrompt, normalizeIndustryResearchSources } = require("../report/industry-research-service.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

await loadEnvFile(path.join(repoRoot, ".env"));

const args = process.argv.slice(2);
const shouldRunResearch = args.includes("--run");
const topic = args.find((arg) => !arg.startsWith("--")) || "具身智能";
const config = getOpenDeepResearchConfig();
const client = createOpenDeepResearchClient({ readRuntimeEnv: getRuntimeEnvValue, getModelConfig });

if (!config.configured) {
  writeStderr("Open Deep Research 未配置：请设置 OPEN_DEEP_RESEARCH_API_URL。");
  process.exitCode = 1;
} else if (shouldRunResearch) {
  await runResearchSmoke(topic);
} else {
  await runConnectionSmoke();
}

async function runConnectionSmoke() {
  const result = await client.testConnection();
  if (!result.ok) {
    writeStderr(`Open Deep Research 连接失败：${result.error || "未知错误"}`);
    process.exitCode = 1;
    return;
  }
  writeStdout(`Open Deep Research 连接正常：${result.baseUrl}`);
  writeStdout(`assistant=${result.assistantId} thread=${result.threadId} latency=${result.latencyMs}ms`);
  writeStdout("如需提交真实行业研究任务，可运行：npm run open-deep-research:smoke -- --run 具身智能");
}

async function runResearchSmoke(entryName) {
  const started = Date.now();
  const result = await client.runResearch({ prompt: buildIndustryResearchPrompt(entryName) });
  const publicPages = normalizeIndustryResearchSources(result.sources, result.report);
  writeStdout(`Open Deep Research 研究完成：${entryName}`);
  writeStdout(`assistant=${result.assistantId} thread=${result.threadId} latency=${Date.now() - started}ms`);
  writeStdout(`reportLength=${result.report.length} sourceCount=${publicPages.length}`);
  writeStdout(result.report.slice(0, 600).trim());
}
