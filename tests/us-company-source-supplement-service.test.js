"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createUsCompanySourceSupplementService } = require("../us-company/source-supplement-service.js");
const { createCandidatePatchService } = require("../us-company/enrichment/candidate-patch-service.js");
const { createUsCompanyFieldEvidenceArbitrationService } = require("../us-company/field-evidence-arbitration-service.js");

const { createDurablePipelineStore } = require("./helpers/durable-pipeline-store.js");

function createFixture(overrides = {}) {
  const writes = [];
  const audits = [];
  const company = { id: "us_1", title: "Acme AI", nameEn: "Acme AI", sourceUrls: [] };
  const service = createUsCompanySourceSupplementService({
    checkpointStore: createDurablePipelineStore(),
    store: {
      readUsCompanyById: async () => company,
      readUsCompanySources: async () => [],
      readUsCompanyVersions: async () => [],
      commitUsCompanySourceSupplement: async (payload) => {
        writes.push(payload);
        return { ok: true, companyId: "us_1" };
      }
    },
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        title: url.includes("acme") ? "About Acme AI" : "Other company",
        text: url.includes("acme")
          ? `Acme AI builds enterprise software. ${"Acme AI platform. ".repeat(10)}`
          : `Different Corp builds hardware. ${"Different Corp product. ".repeat(10)}`
      })
    },
    aiNormalizer: async () => ({ relevantSourceUrls: ["https://acme.test/about"] }),
    profileService: {
      enhanceCandidateProfile: async (candidate) => ({
        ...candidate,
        summary: "Acme AI 是一家企业软件公司。"
      })
    },
    candidatePatchService: createCandidatePatchService({
      normalizeText: (value) => String(value || "").replace(/\s+/g, " ").trim(),
      fieldEvidenceArbitrationService: createUsCompanyFieldEvidenceArbitrationService()
    }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-07-17T00:00:00.000Z",
    ...overrides
  });
  return { service, writes, audits };
}

test("US company source supplement accepts relevant pages and atomically rebuilds profile", async () => {
  const fullText = `${"Acme AI builds enterprise software. ".repeat(300)}TAIL_FACT`;
  const fixture = createFixture({
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        title: url.includes("acme") ? "About Acme AI" : "Other company",
        text: url.includes("acme")
          ? fullText
          : `Different Corp builds hardware. ${"Different Corp product. ".repeat(10)}`
      })
    }
  });
  const result = await fixture.service.supplement({
    companyId: "us_1",
    urlText: "https://acme.test/about\nhttps://other.test/news",
    actor: "editor"
  });

  assert.equal(result.ok, true);
  assert.equal(result.accepted, 1);
  assert.equal(fixture.writes.length, 1);
  assert.equal(fixture.writes[0].sources[0].url, "https://acme.test/about");
  assert.equal(fixture.writes[0].sources[0].text.endsWith("TAIL_FACT"), true);
  assert.equal(fixture.writes[0].company.summary, "Acme AI 是一家企业软件公司。");
  assert.equal(fixture.writes[0].version.source, "manual_source_supplement");
  assert.equal(fixture.audits[0].type, "us_company.sources.supplemented");
  assert.deepEqual(result.attempts.map((item) => item.evaluationStatus), ["supporting", "rejected"]);
});

test("US company source supplement persists automatic profile completion sources", async () => {
  let analyzedSources = [];
  const fixture = createFixture({
    profileSourceCompletionService: {
      complete: async ({ company, sources }) => ({
        ok: true,
        status: "completed",
        reason: "pending_profile_remediation",
        company: {
          ...company,
          sourceMaterials: [...(company.sourceMaterials || []), {
            sourceUrl: "https://profile.example/acme",
            sourceTitle: "Acme customer profile",
            sourceType: "external_article",
            text: "Acme AI serves enterprise customers."
          }]
        },
        sources: [...sources, {
          url: "https://profile.example/acme",
          title: "Acme customer profile",
          sourceType: "external_article",
          text: "Acme AI serves enterprise customers."
        }],
        addedSources: 1,
        completedAt: "2026-07-17T00:00:00.000Z"
      })
    },
    profileService: {
      enhanceCandidateProfile: async (candidate, { sources }) => {
        analyzedSources = sources;
        return { ...candidate, summary: "Acme AI 是一家企业软件公司。" };
      }
    }
  });

  const result = await fixture.service.supplement({
    companyId: "us_1",
    urlText: "https://acme.test/about",
    actor: "editor"
  });

  assert.equal(result.ok, true);
  assert.equal(analyzedSources.length, 2);
  assert.deepEqual(fixture.writes[0].sources.map((source) => source.url), [
    "https://acme.test/about",
    "https://profile.example/acme"
  ]);
  assert.equal(fixture.writes[0].company.profileSourceCompletion.addedSources, 1);
});

test("US company source supplement reconciles current fields from new and existing evidence", async () => {
  let analyzedPages = [];
  const fixture = createFixture({
    store: {
      readUsCompanyById: async () => ({
        id: "us_1",
        title: "Obsidian Security",
        website: "https://studio-obsidian.com",
        fundingRound: "Series D",
        fundingAmount: "$85M",
        verificationIssues: ["公司官方网站未在来源中出现。"]
      }),
      readUsCompanySources: async () => [{
        url: "https://news.example/obsidian",
        title: "Obsidian Security funding",
        text: "Obsidian Security raised funding.",
        sourceType: "funding_news",
        sourceStrength: "medium"
      }],
      readUsCompanyVersions: async () => [],
      commitUsCompanySourceSupplement: async (payload) => {
        fixture.writes.push(payload);
        return { ok: true, companyId: "us_1" };
      }
    },
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        title: "About Obsidian Security",
        text: `Obsidian Security protects SaaS applications. ${"Obsidian Security platform. ".repeat(10)}`
      })
    },
    aiNormalizer: async (_company, pages) => {
      analyzedPages = pages;
      return {
        isTargetOperatingCompany: true,
        website: "https://www.obsidiansecurity.com/",
        oneLinerEn: "Obsidian Security protects SaaS applications.",
        oneLinerZh: "Obsidian Security 为企业保护 SaaS 应用。",
        descriptionZh: "公司提供 SaaS 安全与身份威胁防护平台。",
        headquartersText: "Palo Alto, California",
        ceo: "Hasan Imam",
        founders: ["Hasan Imam", "Ben Johnson", "Glenn Chisholm"],
        founderProfiles: [{
          name: "Hasan Imam",
          role: "Co-founder and CEO",
          backgroundZh: "联合创始人兼首席执行官",
          sourceUrl: "https://www.obsidiansecurity.com/company"
        }],
        relevantSourceUrls: ["https://www.obsidiansecurity.com/company"],
        strongSourceUrls: ["https://www.obsidiansecurity.com/company"],
        verificationIssues: []
      };
    }
  });

  const result = await fixture.service.supplement({
    companyId: "us_1",
    urlText: "https://www.obsidiansecurity.com/company"
  });

  assert.equal(result.ok, true);
  assert.equal(analyzedPages.some((page) => page.url === "https://news.example/obsidian"), true);
  assert.equal(fixture.writes[0].company.website, "https://www.obsidiansecurity.com/");
  assert.equal(fixture.writes[0].company.domain, "obsidiansecurity.com");
  assert.equal(fixture.writes[0].company.oneLinerEn, "Obsidian Security protects SaaS applications.");
  assert.equal(fixture.writes[0].company.oneLinerZh, "Obsidian Security 为企业保护 SaaS 应用。");
  assert.equal(fixture.writes[0].company.descriptionZh, "公司提供 SaaS 安全与身份威胁防护平台。");
  assert.equal(fixture.writes[0].company.headquartersText, "Palo Alto, California");
  assert.equal(fixture.writes[0].company.ceo, "Hasan Imam");
  assert.deepEqual(fixture.writes[0].company.founders, ["Hasan Imam", "Ben Johnson", "Glenn Chisholm"]);
  assert.equal(fixture.writes[0].company.founderProfiles[0].role, "Co-founder and CEO");
  assert.deepEqual(fixture.writes[0].company.companyIdentity.founders, ["Hasan Imam", "Ben Johnson", "Glenn Chisholm"]);
  assert.equal(fixture.writes[0].company.fundingRound, "Series D");
  assert.equal(fixture.writes[0].company.fundingAmount, "$85M");
  assert.deepEqual(fixture.writes[0].company.verificationIssues, []);
});

test("US company source supplement respects profile v2 off mode", async () => {
  const fixture = createFixture({
    companyProfileV2Options: { mode: "off" }
  });
  const result = await fixture.service.supplement({
    companyId: "us_1",
    urlText: "https://acme.test/about",
    actor: "editor"
  });

  assert.equal(result.ok, true);
  assert.equal(fixture.writes[0].company.companyProfile, undefined);
  assert.equal(fixture.writes[0].company.companyProfileProjection, undefined);
});

test("US company source supplement does not write unrelated or duplicate pages", async () => {
  const fixture = createFixture({
    store: {
      readUsCompanyById: async () => ({ id: "us_1", title: "Acme AI" }),
      readUsCompanySources: async () => [{ url: "https://acme.test/about" }],
      readUsCompanyVersions: async () => [],
      commitUsCompanySourceSupplement: async (payload) => {
        fixture.writes.push(payload);
        return { ok: true };
      }
    }
  });
  const result = await fixture.service.supplement({
    companyId: "us_1",
    urlText: "https://acme.test/about\nhttps://other.test/news"
  });

  assert.equal(result.ok, true);
  assert.equal(result.accepted, 0);
  assert.equal(fixture.writes.length, 0);
  assert.match(result.attempts[0].evaluationReason, /已经存在/);
  assert.match(result.attempts[1].evaluationReason, /不匹配/);
  assert.match(result.message, /不匹配/);
});

test("US company source supplement reports an existing source without calling it an entity mismatch", async () => {
  const fixture = createFixture({
    store: {
      readUsCompanyById: async () => ({ id: "us_1", title: "Acme AI" }),
      readUsCompanySources: async () => [{ url: "https://acme.test/about" }],
      readUsCompanyVersions: async () => [],
      commitUsCompanySourceSupplement: async () => ({ ok: true })
    }
  });

  const result = await fixture.service.supplement({
    companyId: "us_1",
    urlText: "https://acme.test/about"
  });

  assert.equal(result.ok, true);
  assert.equal(result.accepted, 0);
  assert.match(result.message, /已经存在/);
  assert.doesNotMatch(result.message, /不匹配/);
});

test("US company source supplement fails closed when profile rebuild fails", async () => {
  const fixture = createFixture({
    profileService: {
      enhanceCandidateProfile: async () => {
        throw new Error("model unavailable");
      }
    }
  });
  const result = await fixture.service.supplement({
    companyId: "us_1",
    urlText: "https://acme.test/about"
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /来源未写入/);
  assert.equal(fixture.writes.length, 0);
});

test("US source supplement forwards caller cancellation to profile rebuild", async () => {
  const controller = new AbortController();
  const fixture = createFixture({
    profileService: {
      enhanceCandidateProfile: async (_company, { context }) => {
        assert.equal(context.signal.aborted, false);
        controller.abort(new Error("cancel source rebuild"));
        context.signal.throwIfAborted();
      }
    }
  });
  const result = await fixture.service.supplement({
    companyId: "us_1", urlText: "https://acme.test/about", signal: controller.signal
  });
  assert.equal(result.ok, false);
  assert.equal(fixture.writes.length, 0);
  assert.match(result.error, /cancel source rebuild/);
});

test("US company source supplement records crawler and AI failures without writing", async () => {
  const recorded = [];
  const fixture = createFixture({
    aiNormalizer: async () => {
      throw new Error("classifier unavailable");
    },
    sourceProcessingService: {
      recordAttempts: async (_owner, attempts) => recorded.push(...attempts)
    }
  });

  const result = await fixture.service.supplement({
    companyId: "us_1",
    urlText: "https://acme.test/about"
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /classifier unavailable/);
  assert.equal(fixture.writes.length, 0);
  assert.equal(recorded[0].status, "failed");
  assert.match(recorded[0].error, /来源相关性判断失败/);
});

test("US company source supplement resumes fetched pages from a durable checkpoint", async () => {
  const checkpointStore = createDurablePipelineStore();
  let fetches = 0;
  let normalizations = 0;
  const fixture = createFixture({
    checkpointStore,
    crawlerService: {
      fetchPublicPage: async (url) => {
        fetches += 1;
        return { url, title: "About Acme AI", text: `Acme AI platform. ${"evidence ".repeat(20)}` };
      }
    },
    aiNormalizer: async () => {
      normalizations += 1;
      if (normalizations === 1) throw new Error("temporary model failure");
      return { relevantSourceUrls: ["https://acme.test/about"] };
    }
  });

  const first = await fixture.service.supplement({ companyId: "us_1", url: "https://acme.test/about" });
  const second = await fixture.service.supplement({ companyId: "us_1", url: "https://acme.test/about" });

  assert.equal(first.ok, false);
  assert.equal(second.ok, true);
  assert.equal(fetches, 1);
  assert.equal(normalizations, 2);
  assert.deepEqual([...checkpointStore.records.values()][0].data.completedStages,
    ["fetched", "assessed", "prepared", "generated", "rebuilt", "persisted"]);
});

test("US company source supplement keeps committed success when observability writes fail", async () => {
  const errors = [];
  const fixture = createFixture({
    sourceProcessingService: {
      recordAttempts: async () => {
        throw new Error("attempt store unavailable");
      }
    },
    appendAuditEvent: async () => {
      throw new Error("audit store unavailable");
    },
    logger: {
      error: (message, detail) => errors.push({ message, detail })
    }
  });

  const result = await fixture.service.supplement({
    companyId: "us_1",
    urlText: "https://acme.test/about"
  });

  assert.equal(result.ok, true);
  assert.equal(result.accepted, 1);
  assert.equal(fixture.writes.length, 1);
  assert.equal(errors.length, 2);
  assert.match(errors[0].message, /attempt recording failed/);
  assert.match(errors[1].message, /audit recording failed/);
});

test("US company source supplement returns atomic store failure without recording adoption", async () => {
  let recorded = 0;
  const fixture = createFixture({
    store: {
      readUsCompanyById: async () => ({ id: "us_1", title: "Acme AI" }),
      readUsCompanySources: async () => [],
      readUsCompanyVersions: async () => [],
      commitUsCompanySourceSupplement: async () => ({ ok: false, error: "transaction rolled back" })
    },
    sourceProcessingService: {
      recordAttempts: async () => {
        recorded += 1;
      }
    }
  });

  const result = await fixture.service.supplement({
    companyId: "us_1",
    urlText: "https://acme.test/about"
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /transaction rolled back/);
  assert.equal(recorded, 0);
});
