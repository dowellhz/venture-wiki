import { chromium, request } from "playwright";
import {
  cleanupSmokeEntry,
  registerSmokeFixture
} from "./smoke-fixture-lifecycle.mjs";

export function readSmokeOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  return {
    baseUrl: String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    headless: String(args.headless || env.WIKI_SMOKE_HEADLESS || "1") !== "0",
    timeoutMs: positiveInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 30000)
  };
}

export async function withAuthenticatedApi(options, run) {
  requireCredentials(options);
  return withApiContext(options, async (context) => {
    await loginRequest(context, options);
    return run(context);
  });
}

export async function cleanupSmokeEntryWithAuthenticatedApi(options, entryId) {
  return withAuthenticatedApi(options, (client) => cleanupSmokeEntry(client, entryId));
}

export async function withApiContext(options, run) {
  const context = await request.newContext({
    baseURL: options.baseUrl,
    timeout: options.timeoutMs || 30000
  });
  try {
    return await run(context);
  } finally {
    await context.dispose();
  }
}

export async function withAuthenticatedPage(options, run) {
  requireCredentials(options);
  return withBrowserPage(options, async (page, context) => {
    await loginRequest(context.request, options);
    return run(page, context);
  });
}

export async function withBrowserPage(options, run, contextOptions = {}) {
  const browser = await chromium.launch({ headless: options.headless !== false });
  const context = await browser.newContext({ baseURL: options.baseUrl, ...contextOptions });
  const page = await context.newPage();
  page.setDefaultTimeout(options.timeoutMs || 30000);
  try {
    return await run(page, context);
  } finally {
    await context.close();
    await browser.close();
  }
}

export async function loginRequest(client, options) {
  const response = await client.post("/api/auth/login", {
    data: { username: options.username, password: options.password }
  });
  if (!response.ok()) throw new Error(`login failed: ${response.status()} ${await response.text()}`);
  const payload = await response.json();
  if (payload.ok !== true) throw new Error(payload.error || "login failed");
  return payload;
}

export async function readJson(response, label) {
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`${label} returned non-JSON status=${response.status()}`);
  }
  if (!response.ok() || payload.ok === false) throw new Error(`${label} failed: ${payload.error || response.status()}`);
  return payload;
}

export async function assertResponseOk(response, label) {
  if (response.ok()) return;
  let detail = "";
  try {
    detail = String(await response.text()).trim();
  } catch {
    detail = "";
  }
  throw new Error(`${label} failed: ${response.status()}${detail ? ` ${detail}` : ""}`);
}

export function createSmokeEntry(runId = createRunId()) {
  return {
    id: `entry_smoke_${runId}`,
    title: `Smoke Fixture ${runId}`,
    type: "公司",
    status: "已发布",
    summary: `smoke fixture ${runId}`,
    companyIntro: `Smoke Fixture ${runId} 是仅用于端到端质量门的临时公司条目。`,
    sections: { 公司介绍: `Smoke Fixture ${runId} 是临时测试条目。`, CEO: "" },
    tags: ["公司", "smoke-fixture"],
    sourceIds: []
  };
}

export async function withSmokeEntry(client, run, entry = createSmokeEntry(), {
  cleanupEntry = (entryId) => cleanupSmokeEntry(client, entryId)
} = {}) {
  await registerSmokeFixture(entry.id);
  let primaryError = null;
  let result;
  try {
    await readJson(await client.post("/api/entries/create", {
      data: {
        entry,
        actor: "smoke-e2e",
        reason: "create smoke fixture",
        responseMode: "compact"
      }
    }), "create smoke entry");
    result = await run(entry);
  } catch (error) {
    primaryError = error;
  }
  let cleanupError = null;
  try {
    await cleanupEntry(entry.id);
  } catch (error) {
    cleanupError = error;
  }
  if (primaryError) {
    if (cleanupError) {
      primaryError.message = `${primaryError.message}; smoke cleanup also failed: ${cleanupError.message}`;
    }
    throw primaryError;
  }
  if (cleanupError) throw cleanupError;
  return result;
}

function requireCredentials(options) {
  if (!options.username || !options.password) throw new Error("WIKI_SMOKE_USERNAME and WIKI_SMOKE_PASSWORD are required");
}

function createRunId() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function parseArgs(argv) {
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
  return args;
}
