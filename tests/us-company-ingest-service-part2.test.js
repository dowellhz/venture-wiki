/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const assert = require("node:assert/strict");

const test = require("node:test");

const { createUsCompanyIngestService } = require("../us-company/ingest-service.js");

const { US_COMPANY_CORE_DETAIL_SECTIONS } = require("../us-company/profile-builder.js");

function createPassthroughComplexProfileService() {
  return {
    enhanceCandidateProfile: async (candidate) => ({
      ...candidate,
      sections: {
        ...(candidate.sections || {}),
        公司简介: candidate.sections?.公司简介 || candidate.oneLinerZh || candidate.descriptionZh || `${candidate.nameEn || candidate.companyName || "US 公司"} 复杂详情。`
      }
    })
  };
}

function atomicStore(store = {}) {
  return {
    commitUsCompanyPublish: async ({ company, sources, versions, fundingBundle, meta }) => {
      const companyResult = await store.upsertUsCompanyRecord(company, meta);
      if (!companyResult?.ok) return companyResult;
      const companyId = companyResult.companyId || company.id;
      const effectiveSources = sources.map((source, index) => ({ ...source, id: `${companyId}:source_${index + 1}` }));
      const effectiveVersions = versions.map((version, index) => ({
        ...version,
        id: `${companyId}:version_${index + 1}`,
        snapshot: { ...version.snapshot, id: companyId }
      }));
      if (store.replaceUsCompanyFundingBundle) await store.replaceUsCompanyFundingBundle(companyId, fundingBundle);
      if (store.replaceUsCompanySupport) await store.replaceUsCompanySupport(companyId, effectiveSources, effectiveVersions);
      return { ok: true, companyId, sources: effectiveSources.length, versions: effectiveVersions.length };
    }
  };
}

test("US company ingest enqueues canonical funding relation projection after atomic publish", async () => {
  const queued = [];
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: {
      commitUsCompanyPublish: async (publication) => ({
        ok: true,
        companyId: "us_relation_1",
        sources: publication.sources.length,
        versions: publication.versions.length,
        sourceRevision: "funding:3:revision_1"
      })
    },
    enqueueRelationProjection: async (companyId, options) => {
      queued.push({ companyId, options });
      return { ok: true, task: { id: "relation_task_1" } };
    }
  });

  const result = await service.publishCandidate({
    id: "candidate_relation_1",
    nameEn: "Relation AI",
    oneLinerZh: "Relation AI 是一家海外企业。",
    sourceUrl: "https://example.com/relation-ai",
    sourceTitle: "Relation AI funding"
  }, { actor: "US radar test", updatedAt: "2026-07-17T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(result.contentRelations.task.id, "relation_task_1");
  assert.deepEqual(queued, [{
    companyId: "us_relation_1",
    options: {
      actor: "US radar test",
      sourceRevision: "funding:3:revision_1"
    }
  }]);
});

test("US company ingest preserves the published company when relation enqueue fails", async () => {
  const audits = [];
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: {
      commitUsCompanyPublish: async () => ({
        ok: true,
        companyId: "us_relation_visible",
        sources: 1,
        versions: 1,
        sourceRevision: "funding:3:visible"
      })
    },
    enqueueRelationProjection: async () => {
      throw new Error("relation queue temporarily unavailable");
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  const result = await service.publishCandidate({
    id: "candidate_relation_visible",
    nameEn: "Visible AI",
    sourceUrl: "https://example.com/visible-ai"
  }, { actor: "US radar test", updatedAt: "2026-07-17T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(result.companyId, "us_relation_visible");
  assert.equal(result.contentRelations.ok, false);
  assert.equal(result.contentRelations.retryable, true);
  assert.equal(audits.some((event) => event.type === "us_company.content_relation_projection.enqueue_failed"), true);
});

test("US company ingest service uses store-resolved company id for support records", async () => {
  const calls = [];
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async (company) => {
        calls.push(["company", company.id, company.title]);
        return { ok: true, companyId: "existing_us_patronus" };
      },
      replaceUsCompanySupport: async (companyId, sources, versions) => {
        calls.push(["support", companyId, sources[0].id, versions[0].id, versions[0].snapshot.id]);
        return { ok: true };
      }
    })
  });

  const result = await service.publishCandidate({
    id: "candidate_patronus",
    nameEn: "Patronus AI",
    sourceUrl: "https://example.com/patronus"
  }, { actor: "test", updatedAt: "2026-07-01T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(result.companyId, "existing_us_patronus");
  assert.deepEqual(calls, [
    ["company", "candidate_patronus", "Patronus AI"],
    ["support", "existing_us_patronus", "existing_us_patronus:source_1", "existing_us_patronus:version_1", "existing_us_patronus"]
  ]);
});

test("US company ingest service keeps only latest round in current financing", async () => {
  let storedCompany = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async (company) => {
        storedCompany = company;
        return { ok: true, companyId: company.id };
      },
      replaceUsCompanySupport: async () => ({ ok: true })
    })
  });

  const result = await service.publishCandidate({
    id: "candidate_multi_round",
    nameEn: "Round AI",
    fundingRound: "Series C",
    fundingAmount: "$35M",
    investors: "C Capital",
    sourceUrl: "https://example.com/round-ai-c",
    fundingEvents: [
      { date: "2026-06-23", round: "Series C", amount: "$35M", investors: "C Capital" },
      { date: "", round: "Series A", amount: "$10M", investors: "A Capital" },
      { date: "2027-01", round: "Series C Extension", amount: "$8M", investors: "Extension Capital" }
    ]
  }, { actor: "test", updatedAt: "2026-07-01T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(storedCompany.formattedSections["融资历史"].rounds.length, 3);
  assert.deepEqual(storedCompany.formattedSections["融资历史"].rounds.map((round) => round.round), ["A轮", "C轮", "C+轮"]);
  assert.deepEqual(storedCompany.formattedSections["本轮融资"].rounds.map((round) => round.round), ["C+轮"]);
});

test("US company ingest service clears generic funding round labels", async () => {
  let storedCompany = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async (company) => {
        storedCompany = company;
        return { ok: true, companyId: company.id };
      },
      replaceUsCompanySupport: async () => ({ ok: true })
    })
  });

  const result = await service.publishCandidate({
    id: "candidate_generalist",
    nameEn: "Generalist AI",
    fundingRound: "Funding Round",
    fundingAmount: "$400M",
    investors: "Radical Ventures",
    sourceUrl: "https://example.com/generalist",
    fundingEvents: [
      { date: "2026-04", round: "Funding Round", amount: "$400M", investors: "Radical Ventures" }
    ]
  }, { actor: "test", updatedAt: "2026-07-01T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(storedCompany.companyIntroData.basicInfo.公司阶段 || "", "");
  assert.equal(storedCompany.companyIntroData.financing.rounds?.[0]?.round || "", "");
  assert.doesNotMatch(JSON.stringify(storedCompany.formattedSections), /Funding Round/);
  assert.equal(JSON.stringify(storedCompany.sections).includes("Funding Round"), false);
});

test("US company ingest service clears missing financing placeholders before publish", async () => {
  let storedCompany = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async (company) => {
        storedCompany = company;
        return { ok: true, companyId: company.id };
      },
      replaceUsCompanySupport: async () => ({ ok: true })
    })
  });

  const result = await service.publishCandidate({
    id: "candidate_missing_financing",
    nameEn: "Missing Money AI",
    fundingRound: "seed",
    fundingAmount: "未披露",
    investors: "未披露",
    sourceUrl: "https://example.com/missing-money",
    fundingEvents: [
      { date: "2026-07", round: "seed", amount: "未披露", investors: "未披露", useOfFunds: "扩大美国市场" }
    ],
    fieldConfidence: [
      { field: "fundingAmount", label: "融资金额", value: "未披露", evidenceCount: 0 },
      { field: "fundingRound", label: "融资轮次", value: "seed", evidenceCount: 1, sourceUrl: "https://example.com/missing-money" }
    ]
  }, { actor: "test", updatedAt: "2026-07-01T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(storedCompany.fundingAmount, "");
  assert.equal(storedCompany.investors, "");
  assert.equal(storedCompany.companyIntroData.financing.amount || "", "");
  assert.equal(storedCompany.companyIntroData.financing.investors || "", "");
  assert.equal(storedCompany.formattedSections["本轮融资"].rounds[0].amount || "", "");
  assert.equal(storedCompany.formattedSections["本轮融资"].rounds[0].investors || "", "");
  assert.doesNotMatch(JSON.stringify(storedCompany.sections), /未披露/);
  assert.doesNotMatch(JSON.stringify(storedCompany.formattedSections), /未披露/);
  assert.doesNotMatch(JSON.stringify(storedCompany.fieldEvidence), /未披露/);
});

test("US company ingest service formats late letter rounds through J", async () => {
  let storedCompany = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async (company) => {
        storedCompany = company;
        return { ok: true, companyId: company.id };
      },
      replaceUsCompanySupport: async () => ({ ok: true })
    })
  });

  await service.publishCandidate({
    id: "candidate_late_round",
    nameEn: "Late AI",
    fundingRound: "Series J Extension",
    fundingAmount: "$1B",
    sourceUrl: "https://example.com/late-ai",
    fundingEvents: [
      { date: "2025-01", round: "Series H", amount: "$500M" },
      { date: "2026-01", round: "Series J Extension", amount: "$1B" }
    ]
  }, { actor: "test", updatedAt: "2026-07-01T00:00:00.000Z" });

  assert.deepEqual(storedCompany.formattedSections["融资历史"].rounds.map((round) => round.round), ["H轮", "J+轮"]);
  assert.deepEqual(storedCompany.formattedSections["本轮融资"].rounds.map((round) => round.round), ["J+轮"]);
});

test("US company ingest service writes complex profile output before publishing", async () => {
  let profileInput = null;
  let storedCompany = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: {
      enhanceCandidateProfile: async (candidate, context) => {
        profileInput = { candidate, context };
        return {
          ...candidate,
          summary: "Native AI 是一家面向企业流程自动化的 AI 平台公司。",
          companyIntro: "复杂模式生成的公司介绍。",
          sections: {
            公司简介: "Native AI 是一家面向企业流程自动化的 AI 平台公司。",
            核心业务: "公司提供企业流程自动化平台。",
            商业模式: "公司通过企业级软件订阅和服务收费。"
          },
          companyIntroData: {
            progress: {
              overall: "总体经营情况：公司正在推进商业化。"
            }
          }
        };
      }
    },
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async (company) => {
        storedCompany = company;
        return { ok: true, companyId: company.id };
      },
      replaceUsCompanySupport: async () => ({ ok: true })
    })
  });

  const result = await service.publishCandidate({
    id: "candidate_complex_1",
    nameEn: "Native AI",
    oneLinerZh: "Native AI 是一家美国创业公司。",
    sourceUrl: "https://example.com/native"
  }, { actor: "test", updatedAt: "2026-07-01T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(profileInput.candidate.nameEn, "Native AI");
  assert.equal(profileInput.context.sources.length, 1);
  assert.equal(storedCompany.summary, "Native AI 是一家面向企业流程自动化的 AI 平台公司。");
  assert.equal(storedCompany.sections["商业模式"], "公司通过企业级软件订阅和服务收费。");
  assert.match(storedCompany.companyIntro, /复杂模式生成的公司介绍|经营进展/);
});
