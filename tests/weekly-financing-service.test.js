const test = require("node:test");
const assert = require("node:assert/strict");

const { createWeeklyFinancingService } = require("../weekly-financing/weekly-financing-service.js");
test("weekly financing service writes digest through injected storage", async () => {
  const storage = createMemoryStorage();
  let appState = {};
  const service = createWeeklyFinancingService({
    storage,
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    now: () => "2026-07-03T00:00:00.000Z",
    readState: async () => appState,
    writeState: async (next) => { appState = next; },
    emailSender: {
      sendWeeklyDigestEmail: async (payload) => ({
        ok: true,
        status: "sent",
        provider: "mock",
        recipients: payload.recipients || [],
        attachments: (payload.attachments || []).map((item) => ({ filename: item.filename, size: item.content.length })),
        sentAt: "2026-07-03T00:00:00.000Z"
      })
    },
    pdfRenderer: async () => Buffer.from("%PDF weekly")
  });
  appState = {
    financingRadar: {
      candidates: [{
        id: "candidate_1",
        companyName: "本周融资公司",
        autoIngestStatus: "completed",
        financingDate: "2026-07-02",
        round: "A轮",
        amount: "1亿元",
        investors: "测试资本",
        industry: "机器人",
        sourceUrl: "https://example.com/week"
      }]
    },
    entries: [],
    sources: []
  };

  await service.subscribeEmail({ email: "reader@example.com" });

  const result = await service.generateDigest({
    from: "2026-06-26",
    to: "2026-07-02",
    noPostgres: true,
    minCompanies: 1,
    sendEmail: true
  });

  assert.equal(result.ok, true);
  assert.equal(result.events, 1);
  assert.equal(result.email.status, "sent");
  assert.deepEqual(result.email.recipients, ["reader@example.com"]);
  assert.equal(result.email.attachments[0].filename.endsWith(".pdf"), true);
  assert.equal(storage.has("/repo/data/weekly-financing/compare_2026-06-26_2026-07-02/events.json"), true);
  assert.equal(storage.has("/repo/data/weekly-financing/compare_2026-06-26_2026-07-02/investment-themes.json"), true);
  assert.equal(storage.has("/repo/data/weekly-financing/compare_2026-06-26_2026-07-02/email.md"), true);
  assert.equal(storage.has("/repo/data/weekly-financing/compare_2026-06-26_2026-07-02/email.html"), true);
  assert.equal(storage.has("/repo/data/weekly-financing/compare_2026-06-26_2026-07-02/email-summary.md"), true);
  assert.equal(storage.has("/repo/data/weekly-financing/compare_2026-06-26_2026-07-02/weekly-financing-digest.pdf"), true);
  assert.equal(storage.has("/repo/data/weekly-financing/compare_2026-06-26_2026-07-02/research-prompt.md"), true);
  assert.equal(storage.has("/repo/data/weekly-financing/compare_2026-06-26_2026-07-02/email-result.json"), true);

  const status = await service.getStatus();
  assert.equal(status.ok, true);
  assert.equal(status.digests.length, 1);
  assert.equal(status.digests[0].eventCount, 1);
  assert.equal(status.subscriptionCount, 1);
});

test("weekly healthcare generation classifies the full candidate pool and writes a frozen manifest", async () => {
  const storage = createMemoryStorage();
  const classifiedInputs = [];
  const service = createWeeklyFinancingService({
    storage,
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    readState: async () => ({
      financingRadar: {
        candidates: [{
          id: "medical_candidate",
          companyName: "临床器械公司",
          autoIngestStatus: "completed",
          financingDate: "2026-07-02",
          industry: "未分类",
          summary: "向医院交付临床设备",
          sourceUrl: "https://example.com/medical"
        }, {
          id: "software_candidate",
          companyName: "通用软件公司",
          autoIngestStatus: "completed",
          financingDate: "2026-07-02",
          industry: "企业软件",
          sourceUrl: "https://example.com/software"
        }]
      },
      entries: [],
      sources: []
    }),
    financingReportClassificationService: {
      buildReportManifest: async ({ events, topic }) => {
        classifiedInputs.push(...events);
        const selected = events.filter((event) => event.companyName === "临床器械公司").map((event) => ({
          ...event,
          topicClassification: {
            topic,
            decision: "included",
            included: true,
            confidence: 0.95,
            subSector: "医疗健康 / 医疗器械",
            method: "structured_ai"
          },
          topicClassifications: {
            healthcare: {
              topic,
              decision: "included",
              included: true,
              confidence: 0.95,
              subSector: "医疗健康 / 医疗器械",
              method: "structured_ai"
            }
          }
        }));
        return {
          ok: true,
          events: selected,
          annotatedEvents: selected,
          assessments: [{ decision: "included", included: true, method: "structured_ai" }],
          warnings: [],
          classifiedAt: "2026-08-02T00:00:00.000Z",
          manifest: {
            id: "frm_healthcare",
            revision: "manifest_revision",
            reportKind: "weekly",
            topic,
            selectedCount: 1,
            uncertainCount: 0,
            eventIds: selected.map((event) => event.id),
            assessments: [],
            warnings: [],
            generatedAt: "2026-08-02T00:00:00.000Z"
          }
        };
      }
    }
  });

  const result = await service.generateDigest({
    from: "2026-06-26",
    to: "2026-07-02",
    variant: "healthcare",
    noPostgres: true,
    minCompanies: 1
  });

  assert.equal(result.ok, true);
  assert.equal(classifiedInputs.length, 4);
  assert.equal(result.events, 1);
  assert.equal(result.digest.financingGrowth.charts[0].kind, "line");
  assert.equal(result.digest.classificationManifest.revision, "manifest_revision");
  const manifest = await storage.readJson("/repo/data/weekly-financing/healthcare_2026-06-26_2026-07-02/report-manifest.json", null);
  assert.deepEqual(manifest.eventIds, ["weekly_event_cn_medical_candidate"]);
});

test("weekly financing service returns Result failure for missing digest", async () => {
  const storage = createMemoryStorage();
  const service = createWeeklyFinancingService({
    storage,
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    pdfRenderer: async () => Buffer.from("%PDF weekly")
  });

  const result = await service.sendExistingDigestEmail({ id: "missing" });

  assert.equal(result.ok, false);
  assert.equal(result.error, "Digest not found");
});

test("weekly financing service refreshes existing email pdf from research report", async () => {
  const storage = createMemoryStorage();
  const outputDir = "/repo/data/weekly-financing/cn_2026-06-29_2026-07-05";
  const rendered = [];
  const sent = [];
  const service = createWeeklyFinancingService({
    storage,
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    emailSender: {
      sendWeeklyDigestEmail: async (payload) => {
        sent.push(payload);
        return { ok: true, status: "sent", recipients: payload.recipients || [], attachments: payload.attachments || [] };
      }
    },
    pdfRenderer: async ({ markdown }) => {
      rendered.push(markdown);
      return Buffer.from(`%PDF ${markdown}`);
    }
  });

  await storage.ensureDir(outputDir);
  await storage.writeJson(`${outputDir}/digest.json`, {
    id: "weekly_cn_financing_2026-06-29_2026-07-05",
    title: "中国速递",
    subject: "中国速递",
    research: { status: "completed" }
  });
  await storage.writeText(`${outputDir}/email.md`, "# Email digest");
  await storage.writeText(`${outputDir}/email-summary.md`, "# Email summary");
  await storage.writeText(`${outputDir}/email-summary.html`, "<p>Email summary</p>");
  await storage.writeText(`${outputDir}/research-report.md`, "# Research report");
  await storage.writeBuffer(`${outputDir}/weekly-financing-digest.pdf`, Buffer.from("%PDF stale"));

  const result = await service.sendExistingDigestEmail({ outputDir, test: true });

  assert.equal(result.ok, true);
  assert.deepEqual(rendered, ["# Research report"]);
  assert.equal(sent[0].attachments[0].content.toString(), "%PDF # Research report");
  assert.match(await storage.readText(`${outputDir}/email-summary.html`, ""), /<div class="hero">/);
});

test("weekly financing service uses entry pdf attachment when entry id is provided", async () => {
  const storage = createMemoryStorage();
  const outputDir = "/repo/data/weekly-financing/cn_2026-06-29_2026-07-05";
  const sent = [];
  const service = createWeeklyFinancingService({
    storage,
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    emailSender: {
      sendWeeklyDigestEmail: async (payload) => {
        sent.push(payload);
        return { ok: true, status: "sent", recipients: [], attachments: payload.attachments || [] };
      }
    },
    pdfRenderer: async () => Buffer.from("%PDF weekly"),
    entryPdfRenderer: async (entryId) => Buffer.from(`%PDF entry ${entryId}`)
  });

  await storage.ensureDir(outputDir);
  await storage.writeJson(`${outputDir}/digest.json`, {
    id: "weekly_cn_financing_2026-06-29_2026-07-05",
    title: "中国速递",
    subject: "中国速递",
    research: { status: "completed" }
  });
  await storage.writeText(`${outputDir}/email.md`, "# Email digest");
  await storage.writeText(`${outputDir}/email-summary.md`, "# Email summary");
  await storage.writeText(`${outputDir}/email-summary.html`, "<p>Email summary</p>");
  await storage.writeText(`${outputDir}/research-report.md`, "# Research report");

  const result = await service.sendExistingDigestEmail({
    outputDir,
    entryId: "weekly_cn_financing_brief_2026-06-29_2026-07-05",
    test: true
  });

  assert.equal(result.ok, true);
  assert.equal(sent[0].attachments[0].content.toString(), "%PDF entry weekly_cn_financing_brief_2026-06-29_2026-07-05");
});

test("weekly financing service ignores stale research report when digest research failed", async () => {
  const storage = createMemoryStorage();
  const outputDir = "/repo/data/weekly-financing/compare_2026-06-29_2026-07-05";
  const rendered = [];
  const service = createWeeklyFinancingService({
    storage,
    rootDir: "/repo",
    dataDir: "/repo/data/weekly-financing",
    emailSender: {
      sendWeeklyDigestEmail: async (payload) => ({ ok: true, status: "sent", recipients: [], attachments: payload.attachments || [] })
    },
    pdfRenderer: async ({ markdown }) => {
      rendered.push(markdown);
      return Buffer.from(`%PDF ${markdown}`);
    }
  });

  await storage.ensureDir(outputDir);
  await storage.writeJson(`${outputDir}/digest.json`, {
    id: "weekly_compare_financing_2026-06-29_2026-07-05",
    title: "国内与海外对照",
    subject: "国内与海外对照",
    research: { status: "failed", error: "failed" }
  });
  await storage.writeText(`${outputDir}/email.md`, "# Current email digest");
  await storage.writeText(`${outputDir}/email-summary.md`, "# Email summary");
  await storage.writeText(`${outputDir}/email-summary.html`, "<p>Email summary</p>");
  await storage.writeText(`${outputDir}/research-report.md`, "# Stale research report");

  const result = await service.sendExistingDigestEmail({ outputDir, test: true });

  assert.equal(result.ok, true);
  assert.deepEqual(rendered, ["# Current email digest"]);
});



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
