const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyIngestService } = require("../us-company/ingest-service.js");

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
    commitUsCompanyPublish: async ({ company, sources, versions, meta }) => {
      const companyResult = await store.upsertUsCompanyRecord(company, meta);
      if (!companyResult?.ok) return companyResult;
      const companyId = companyResult.companyId || company.id;
      const effectiveSources = sources.map((source, index) => ({ ...source, id: `${companyId}:source_${index + 1}` }));
      const effectiveVersions = versions.map((version, index) => ({
        ...version,
        id: `${companyId}:version_${index + 1}`,
        snapshot: { ...version.snapshot, id: companyId }
      }));
      if (store.replaceUsCompanySupport) await store.replaceUsCompanySupport(companyId, effectiveSources, effectiveVersions);
      return { ok: true, companyId, sources: effectiveSources.length, versions: effectiveVersions.length };
    }
  };
}
test("US company ingest service excludes stale source excerpts outside current sources", async () => {
  let supportSources = [];
  let storedCompany = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async (company) => {
        storedCompany = company;
        return { ok: true, companyId: company.id };
      },
      replaceUsCompanySupport: async (companyId, sources) => {
        supportSources = sources;
        return { ok: true, companyId };
      }
    })
  });

  const result = await service.publishCandidate({
    id: "candidate_clean_sources",
    nameEn: "Orderful",
    sourceUrl: "https://siliconangle.com/orderful",
    sourceTitle: "Orderful raises Series C",
    sourceUrls: ["https://siliconangle.com/orderful"],
    sourceExcerpts: [
      {
        sourceUrl: "https://siliconangle.com/orderful",
        sourceTitle: "Orderful raises Series C",
        sourceType: "funding_news",
        excerpt: "Orderful raised a Series C round."
      },
      {
        sourceUrl: "https://www.office.com/",
        sourceTitle: "Microsoft 365",
        sourceType: "official_site",
        excerpt: "Microsoft 365 home page."
      },
      {
        sourceUrl: "https://hanime.tv/search",
        sourceTitle: "Watch Free Hentai Video Streams Online",
        sourceType: "blocked",
        excerpt: "Search page."
      }
    ]
  }, { actor: "test", updatedAt: "2026-07-01T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.deepEqual(supportSources.map((source) => source.url), ["https://siliconangle.com/orderful"]);
  assert.deepEqual(storedCompany.sourceExcerpts.map((source) => source.sourceUrl), ["https://siliconangle.com/orderful"]);
});

test("US company ingest service does not publish when complex profile generation fails", async () => {
  let wrote = false;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: {
      enhanceCandidateProfile: async () => {
        throw new Error("complex timeout");
      }
    },
    usCompanyStore: atomicStore({
      upsertUsCompanyRecord: async () => {
        wrote = true;
        return { ok: true };
      },
      replaceUsCompanySupport: async () => {
        wrote = true;
        return { ok: true };
      }
    })
  });

  await assert.rejects(
    () => service.publishCandidate({
      id: "candidate_timeout",
      nameEn: "Timeout AI",
      sourceUrl: "https://example.com/timeout"
    }, { actor: "test", updatedAt: "2026-07-01T00:00:00.000Z" }),
    /complex timeout/
  );
  assert.equal(wrote, false);
});

test("US company ingest completes sparse sources before profile generation", async () => {
  let storedSources = [];
  let analyzedSources = [];
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileSourceCompletionService: {
      complete: async ({ company, sources }) => ({
        ok: true,
        status: "completed",
        reason: "ambiguous_sparse_sources",
        company: {
          ...company,
          sourceUrls: [company.sourceUrl, "https://profile.example/othello"],
          sourceMaterials: [{
            sourceUrl: "https://profile.example/othello",
            sourceTitle: "Othello company profile",
            sourceType: "external_article",
            text: "Othello provides AI sales coaching for enterprise sales teams."
          }]
        },
        sources: [...sources, {
          url: "https://profile.example/othello",
          title: "Othello company profile",
          sourceType: "external_article",
          text: "Othello provides AI sales coaching for enterprise sales teams."
        }],
        addedSources: 1,
        completedAt: "2026-08-07T00:00:00.000Z"
      })
    },
    profileService: {
      enhanceCandidateProfile: async (candidate, { sources }) => {
        analyzedSources = sources;
        return { ...candidate, sections: { 公司简介: "Othello 是一家 AI 销售辅导公司。" } };
      }
    },
    usCompanyStore: {
      commitUsCompanyPublish: async ({ sources }) => {
        storedSources = sources;
        return { ok: true, companyId: "us_othello", sources: sources.length, versions: 1 };
      }
    }
  });

  const result = await service.publishCandidate({
    id: "us_othello",
    nameEn: "Othello",
    sourceUrl: "https://news.example/othello",
    sourceTitle: "Othello raises funding",
    sourceExcerpt: "Othello raised $6.85M."
  }, { updatedAt: "2026-08-07T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(analyzedSources.length, 2);
  assert.deepEqual(storedSources.map((source) => source.url), [
    "https://news.example/othello",
    "https://profile.example/othello"
  ]);
});

test("US company ingest keeps sparse content publishable when source completion fails", async () => {
  let storedCompany = null;
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileSourceCompletionService: {
      complete: async ({ company, sources }) => ({
        ok: false,
        status: "failed",
        reason: "ambiguous_sparse_sources",
        error: "search timeout",
        company,
        sources
      })
    },
    profileService: createPassthroughComplexProfileService(),
    usCompanyStore: {
      commitUsCompanyPublish: async ({ company }) => {
        storedCompany = company;
        return { ok: true, companyId: company.id, sources: 1, versions: 1 };
      }
    }
  });

  const result = await service.publishCandidate({
    id: "us_sparse",
    nameEn: "Sparse AI",
    oneLinerZh: "Sparse AI 是一家企业软件公司。",
    sourceUrl: "https://news.example/sparse",
    sourceExcerpt: "Sparse AI raised funding."
  });

  assert.equal(result.ok, true);
  assert.equal(storedCompany.profileSourceCompletion.status, "failed");
  assert.equal(storedCompany.profileSourceCompletion.error, "search timeout");
});
