const test = require("node:test");
const assert = require("node:assert/strict");

const { createWeeklyFinancingService } = require("../weekly-financing/weekly-financing-service.js");
const { createResearchInputRevision } = require("../weekly-financing/weekly-financing-service-utils.js");
const { Result } = require("../shared/result.js");

function createCleanFactAuditModel() {
  return {
    generateJson: async () => Result.ok({ value: { issues: [], contentIssues: [] } })
  };
}

function weeklyCandidate() {
  return {
    id: "candidate_1",
    companyName: "本周融资公司",
    autoIngestStatus: "completed",
    financingDate: "2026-07-02",
    round: "A轮",
    amount: "1亿元",
    investors: "测试资本",
    industry: "机器人",
    sourceUrl: "https://example.com/week"
  };
}

function cnResearchReport() {
  return [
    "# 摘要",
    "本周中国融资活跃。",
    "# 中国大额融资Top 10",
    "测试公司完成融资。",
    "# 中国Seed和A轮创业动向",
    "早期项目活跃。",
    "# 中国投资趋势分析",
    "资金关注机器人。",
    "# 专题方向与机构信号",
    "测试资本活跃。",
    "# 风险与待核验信息",
    "部分金额需核验。",
    "# 参考来源",
    "- [1] [Source](https://example.com/source)"
  ].join("\n\n");
}

function createMemoryStorage() {
  const files = new Map();
  const dirs = new Map();
  let mtimeMs = 1;

  function normalize(value = "") {
    const normalized = String(value || "").replace(/\\/g, "/").replace(/\/+/g, "/");
    return normalized.startsWith("/") ? normalized : `/${normalized}`;
  }

  function join(...parts) {
    return normalize(parts.filter(Boolean).join("/"));
  }

  function resolve(...parts) {
    return join(...parts);
  }

  function parentDir(filePath) {
    const normalized = normalize(filePath);
    const index = normalized.lastIndexOf("/");
    return index > 0 ? normalized.slice(0, index) : "/";
  }

  function baseName(filePath) {
    return normalize(filePath).split("/").filter(Boolean).pop() || "";
  }

  return {
    join,
    resolve,
    has(filePath) {
      return files.has(normalize(filePath));
    },
    async ensureDir(dirPath) {
      dirs.set(normalize(dirPath), { mtimeMs: ++mtimeMs });
    },
    async readText(filePath, fallback = "") {
      return files.has(normalize(filePath)) ? files.get(normalize(filePath)) : fallback;
    },
    async readBuffer(filePath, fallback = null) {
      const value = files.get(normalize(filePath));
      if (value === undefined) return fallback;
      return Buffer.isBuffer(value) ? value : Buffer.from(String(value));
    },
    async readJson(filePath, fallback = null) {
      const text = await this.readText(filePath, "");
      return text.trim() ? JSON.parse(text) : fallback;
    },
    async writeText(filePath, value) {
      const normalized = normalize(filePath);
      dirs.set(parentDir(normalized), { mtimeMs: ++mtimeMs });
      files.set(normalized, String(value));
    },
    async writeBuffer(filePath, value) {
      const normalized = normalize(filePath);
      dirs.set(parentDir(normalized), { mtimeMs: ++mtimeMs });
      files.set(normalized, Buffer.isBuffer(value) ? value : Buffer.from(value || ""));
    },
    async writeJson(filePath, value) {
      await this.writeText(filePath, `${JSON.stringify(value, null, 2)}\n`);
    },
    async listDirectories(dirPath, limit = 20) {
      const dir = normalize(dirPath);
      return Array.from(dirs.entries())
        .filter(([child]) => parentDir(child) === dir)
        .map(([child, info]) => ({ name: baseName(child), path: child, mtimeMs: info.mtimeMs }))
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, limit);
    }
  };
}

test("scheduled research run key keeps retry identity stable across regenerated prompts", () => {
  const digest = {
    id: "weekly_cn_financing_2026-06-26_2026-07-02",
    from: "2026-06-26",
    to: "2026-07-02",
    variant: "cn"
  };
  const first = createResearchInputRevision(digest, "prompt generated at 09:00", "weekly:2026-07-06:cn");
  const retry = createResearchInputRevision(digest, "prompt generated at 09:30", "weekly:2026-07-06:cn");
  const nextWeek = createResearchInputRevision(digest, "prompt generated at 09:30", "weekly:2026-07-13:cn");

  assert.equal(first, retry);
  assert.notEqual(first, nextWeek);
});

test("weekly financing service refreshes generated email pdf after research", async () => {
  const storage = createMemoryStorage();
  const rendered = [];
  const sent = [];
  const researchReport = cnResearchReport();
  const service = createWeeklyFinancingService({
    storage,
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    now: () => "2026-07-03T00:00:00.000Z",
    readState: async () => ({ entries: [], sources: [], financingRadar: { candidates: [weeklyCandidate()] } }),
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({ report: researchReport, sources: [{ url: "https://example.com/source" }] })
    },
    structuredJsonModelService: createCleanFactAuditModel(),
    emailSender: {
      sendWeeklyDigestEmail: async (payload) => {
        sent.push(payload);
        return { ok: true, status: "sent", recipients: [], attachments: payload.attachments || [] };
      }
    },
    pdfRenderer: async ({ markdown }) => {
      rendered.push(markdown);
      return Buffer.from(`%PDF ${markdown}`);
    }
  });

  const result = await service.generateDigest({
    from: "2026-06-26",
    to: "2026-07-02",
    noPostgres: true,
    minCompanies: 1,
    variant: "cn",
    runResearch: true,
    sendEmail: true
  });

  assert.equal(result.ok, true);
  assert.equal(String(rendered.at(-1) || "").trim(), researchReport);
  assert.equal(sent[0].attachments[0].content.toString().trim(), `%PDF ${researchReport}`);
});

test("weekly financing research persists checkpoints, raw reports, and a stage trace for resume", async () => {
  const storage = createMemoryStorage();
  let researchCalls = 0;
  const service = createWeeklyFinancingService({
    storage,
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    now: () => "2026-07-03T00:00:00.000Z",
    readState: async () => ({ entries: [], sources: [], financingRadar: { candidates: [weeklyCandidate()] } }),
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async ({ checkpoint }) => {
        researchCalls += 1;
        await checkpoint({
          openDeepResearch: {
            threadId: "thread_resume",
            runId: "run_resume",
            assistantId: "odr",
            status: "run_submitted"
          }
        });
        return {
          threadId: "thread_resume",
          runId: "run_resume",
          assistantId: "odr",
          report: cnResearchReport(),
          sources: [{ url: "https://example.com/source" }]
        };
      }
    },
    structuredJsonModelService: createCleanFactAuditModel(),
    pdfRenderer: async () => Buffer.from("%PDF weekly")
  });
  const options = {
    from: "2026-06-26",
    to: "2026-07-02",
    noPostgres: true,
    minCompanies: 1,
    variant: "cn",
    runResearch: true
  };

  await service.generateDigest(options);
  await service.generateDigest(options);

  const dir = "/repo/data/weekly-financing/cn_2026-06-26_2026-07-02";
  const rawReport = await storage.readText(`${dir}/research-report.raw.md`, "");
  const checkpoint = await storage.readJson(`${dir}/research-checkpoint.json`, null);
  const trace = await storage.readJson(`${dir}/research-trace.json`, null);
  const status = await service.getStatus();
  assert.equal(researchCalls, 1);
  assert.equal(rawReport.trim(), cnResearchReport());
  assert.equal(checkpoint.openDeepResearch.threadId, "thread_resume");
  assert.ok(checkpoint.inputRevision);
  assert.equal(trace.runs.length, 2);
  assert.ok(trace.runs[0].stages.some((item) => item.stage === "research.raw_completed"));
  assert.ok(trace.runs[1].stages.some((item) => item.stage === "research.raw_restored"));
  assert.ok(trace.runs[1].stages.some((item) => item.stage === "research.decided"));
  assert.equal(status.digests[0].researchDiagnostics.traceAvailable, true);
  assert.equal(status.digests[0].researchDiagnostics.checkpoint.threadId, "thread_resume");
});

test("scheduled weekly research starts fresh once and resumes under the same run key", async () => {
  const storage = createMemoryStorage();
  let researchCalls = 0;
  const service = createWeeklyFinancingService({
    storage,
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    now: () => "2026-07-03T00:00:00.000Z",
    readState: async () => ({ entries: [], sources: [], financingRadar: { candidates: [weeklyCandidate()] } }),
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        researchCalls += 1;
        return {
          threadId: `thread_${researchCalls}`,
          runId: `run_${researchCalls}`,
          assistantId: "odr",
          report: cnResearchReport(),
          sources: [{ url: "https://example.com/source" }]
        };
      }
    },
    structuredJsonModelService: createCleanFactAuditModel(),
    pdfRenderer: async () => Buffer.from("%PDF weekly")
  });
  const options = {
    from: "2026-06-26",
    to: "2026-07-02",
    noPostgres: true,
    minCompanies: 1,
    variant: "cn",
    runResearch: true
  };

  await service.generateDigest(options);
  await service.generateDigest({ ...options, researchRunKey: "weekly:2026-07-06:cn" });
  await service.generateDigest({ ...options, researchRunKey: "weekly:2026-07-06:cn" });
  await service.generateDigest({
    ...options,
    researchRunKey: "weekly:2026-07-06:cn",
    forceResearch: true
  });

  const dir = "/repo/data/weekly-financing/cn_2026-06-26_2026-07-02";
  const rawMeta = await storage.readJson(`${dir}/research-result.raw.json`, null);
  assert.equal(researchCalls, 3);
  assert.equal(rawMeta.researchRunKey, "weekly:2026-07-06:cn");
});

test("weekly financing service uses postgres subscription table methods", async () => {
  const storage = createMemoryStorage();
  let subscriptions = [];
  const sent = [];
  const service = createWeeklyFinancingService({
    storage,
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    now: () => "2026-07-03T00:00:00.000Z",
    postgresWikiStore: {
      listWeeklyFinancingSubscriptions: async () => subscriptions,
      subscribeWeeklyFinancingEmail: async ({ email, source }) => {
        subscriptions = [{ email, source, status: "active", createdAt: "2026-07-03T00:00:00.000Z", updatedAt: "2026-07-03T00:00:00.000Z" }];
        return { ok: true };
      },
      readClientState: async () => ({
        entries: [],
        sources: [],
        financingRadar: { candidates: [weeklyCandidate()] },
        usCompanyRadar: {},
        usCompanies: []
      }),
      readSourcesByIds: async () => [],
      readFinancingRadarState: async () => ({ candidates: [weeklyCandidate()] }),
      readUsCompanyRadarState: async () => ({}),
      readUsCompanyRecords: async () => [],
      isEnabled: () => true
    },
    emailSender: {
      sendWeeklyDigestEmail: async (payload) => {
        sent.push(payload);
        return { ok: true, status: "sent", recipients: payload.recipients || [], attachments: payload.attachments || [] };
      }
    },
    pdfRenderer: async () => Buffer.from("%PDF weekly")
  });

  await service.subscribeEmail({ email: "reader@example.com" });
  const result = await service.generateDigest({
    from: "2026-06-26",
    to: "2026-07-02",
    minCompanies: 1,
    sendEmail: true
  });

  assert.equal(result.ok, true);
  assert.deepEqual(sent[0].recipients, ["reader@example.com"]);
});

test("authoritative weekly financing mode never falls back to full app state", async () => {
  let fullStateReads = 0;
  let fullStateWrites = 0;
  const service = createWeeklyFinancingService({
    storage: createMemoryStorage(),
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    postgresWikiStore: {
      isEnabled: () => true,
      listWeeklyFinancingSubscriptions: async () => []
    },
    allowLocalStateFallback: false,
    readState: async () => {
      fullStateReads += 1;
      return {};
    },
    writeState: async () => {
      fullStateWrites += 1;
    }
  });

  const status = await service.getStatus();
  assert.equal(status.ok, true);
  await assert.rejects(
    () => service.readWeeklyFinancingInput({ noPostgres: true }),
    { code: "WEEKLY_FINANCING_STATE_FALLBACK_DISABLED", retryable: false }
  );
  assert.equal(fullStateReads, 0);
  assert.equal(fullStateWrites, 0);
});
