"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const {
  createIndustryResearchSourceService,
  extractResearchSeedUrls,
  isUsableFetchedPage,
  looksLikeToolPrompt
} = require("../report/industry-research-source-service.js");

test("industry research source service deterministically fetches GitHub seed URLs", async () => {
  const calls = [];
  const githubPage = verifiedPage({
    url: "https://github.com/tile-ai/TileRT",
    sourceKind: "github_repository",
    content: "Repository metadata confirms README, releases, issues, contributors, source files and active commits."
  });
  const service = createIndustryResearchSourceService({
    researchAuditService: allowAllResearchAudit(),
    githubRepositorySourceService: {
      supports: () => true,
      fetchRepository: async (url) => {
        calls.push(url);
        return Result.ok({
          repository: "tile-ai/TileRT",
          pages: [githubPage],
          attempts: [{ url, status: "accepted", fetchStatus: "fetched" }]
        });
      }
    },
    crawlerService: { fetchPublicPage: async () => assert.fail("generic crawler should not run") },
    minContentLength: 40
  });

  const result = await service.fetchSeedSources({
    title: "TileRT 研究 https://github.com/tile-ai/TileRT",
    researchRequirements: ""
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, ["https://github.com/tile-ai/TileRT"]);
  assert.equal(result.pages[0].sourceKind, "github_repository");
});

test("industry research source service fetches and fingerprints ordinary pages", async () => {
  const service = createIndustryResearchSourceService({
    researchAuditService: allowAllResearchAudit(),
    githubRepositorySourceService: { supports: () => false },
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        title: "Official documentation",
        text: "Official documentation with enough concrete technical content and verified implementation details.".repeat(3),
        extractionEngine: "crawl4ai"
      })
    },
    now: () => "2026-07-25T00:00:00.000Z",
    minContentLength: 80
  });

  const result = await service.fetchSeedSources({
    title: "技术研究",
    researchRequirements: "以 https://example.com/docs 为主要来源"
  });

  assert.equal(result.ok, true);
  assert.equal(result.pages[0].fetchStatus, "fetched");
  assert.equal(result.pages[0].httpStatus, 200);
  assert.equal(result.pages[0].fetchedAt, "2026-07-25T00:00:00.000Z");
  assert.equal(result.pages[0].contentHash.length, 64);
});

test("industry research source service rejects tool prompts masquerading as page text", async () => {
  const service = createIndustryResearchSourceService({
    researchAuditService: allowAllResearchAudit(),
    githubRepositorySourceService: { supports: () => false },
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        text: "<｜｜DSML｜｜tool_calls><｜｜DSML｜｜invoke name=\"ConductResearch\"> research_topic ".repeat(6)
      })
    },
    minContentLength: 40
  });

  const result = await service.fetchSeedSources({
    title: "研究 https://example.com/fake"
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /未抓取到可核验正文/);
  assert.equal(result.attempts[0].fetchStatus, "failed");
});

test("industry research source service propagates crawler cancellation", async () => {
  const controller = new AbortController();
  const service = createIndustryResearchSourceService({
    githubRepositorySourceService: { supports: () => false },
    crawlerService: {
      fetchPublicPage: async () => {
        controller.abort();
        const error = new Error("cancelled");
        error.name = "AbortError";
        throw error;
      }
    }
  });

  await assert.rejects(
    service.fetchSeedSources({
      title: "研究 https://example.com/cancelled"
    }, { signal: controller.signal }),
    { name: "AbortError" }
  );
});

test("industry research source service excludes fetched pages rejected by semantic audit", async () => {
  const service = createIndustryResearchSourceService({
    researchAuditService: {
      auditResearch: async ({ pages }) => Result.ok({
        acceptedPages: pages.filter((page) => page.url.includes("vllm")),
        rejectedPages: pages.filter((page) => !page.url.includes("vllm")),
        sourceReviews: pages.map((page, index) => ({
          index,
          relevant: page.url.includes("vllm"),
          confidence: 0.98,
          reason: page.url.includes("vllm") ? "主题相关" : "无关词典页面"
        })),
        reportIntegrity: { available: true, complete: true, blocking: false, findings: [] }
      })
    },
    githubRepositorySourceService: { supports: () => false },
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        title: url.includes("vllm") ? "vLLM docs" : "Dictionary",
        text: "足够长度的已抓取网页正文。".repeat(20)
      })
    },
    minContentLength: 40
  });

  const result = await service.hydrateResearchSources([
    { url: "https://github.com/vllm-project/vllm" },
    { url: "https://dictionary.example/speculative" }
  ], {
    title: "Token 效率",
    report: "# 摘要\n完整报告。"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.pages.map((page) => page.url), ["https://github.com/vllm-project/vllm"]);
  assert.deepEqual(result.rejectedPages.map((page) => page.url), ["https://dictionary.example/speculative"]);
});

test("industry research source service continues without seed evidence when relevance audit is unavailable", async () => {
  const service = createIndustryResearchSourceService({
    researchAuditService: {
      auditResearch: async ({ pages }) => Result.fail("model unavailable", {
        acceptedPages: [],
        rejectedPages: pages,
        sourceReviews: []
      })
    },
    githubRepositorySourceService: { supports: () => false },
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        text: "已抓取但暂时无法完成语义审计的正文。".repeat(20)
      })
    },
    minContentLength: 40
  });

  const result = await service.fetchSeedSources({
    title: "Token 效率 https://example.com/seed"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.pages, []);
  assert.equal(result.rejectedPages.length, 1);
  assert.equal(result.relevanceError, "model unavailable");
});

test("industry research source helpers normalize seed URLs and pollution checks", () => {
  assert.deepEqual(extractResearchSeedUrls({
    title: "参考 https://example.com/a。",
    researchRequirements: ["再看 https://example.com/a", "以及 https://example.com/b"]
  }), ["https://example.com/a", "https://example.com/b"]);
  assert.equal(looksLikeToolPrompt("ConductResearch research_topic"), true);
  assert.equal(isUsableFetchedPage(verifiedPage({
    url: "https://example.com/a",
    content: "正常抓取的官方技术资料正文。".repeat(20)
  }), 40), true);
});

function verifiedPage({ url, sourceKind = "public_webpage", content }) {
  return {
    url,
    title: "Verified source",
    rawText: content,
    rawMarkdown: content,
    fetchStatus: "fetched",
    httpStatus: 200,
    fetchedAt: "2026-07-25T00:00:00.000Z",
    contentHash: "a".repeat(64),
    sourceKind,
    extractionEngine: "test"
  };
}

function allowAllResearchAudit() {
  return {
    auditResearch: async ({ pages, report }) => Result.ok({
      acceptedPages: pages,
      rejectedPages: [],
      sourceReviews: pages.map((_page, index) => ({
        index,
        relevant: true,
        confidence: 1,
        reason: "test"
      })),
      reportIntegrity: {
        available: true,
        skipped: !report,
        complete: true,
        blocking: false,
        confidence: 1,
        findings: []
      }
    })
  };
}
