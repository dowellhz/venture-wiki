"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createLegalQueryRewriteService,
  summarizeJurisdictions,
  buildRetrievalQueries,
  normalizeQueryPlan
} = require("../legal-document/legal-query-rewrite-service.js");

test("legal query rewrite service rewrites question with injected model", async () => {
  const service = createLegalQueryRewriteService({
    now: () => "2026-07-09T00:00:00.000Z",
    legalQueryRewriter: {
      rewriteQuestion: async ({ question, jurisdictions }) => {
        assert.equal(question, "这个能转吗？");
        assert.deepEqual(jurisdictions, { cn: 1, us: 1 });
        return {
          rewrittenQuestion: "合同权益转让是否需要出租人书面同意",
          queryPlan: {
            entities: ["承租人", "出租人"],
            relations: ["合同权益转让"],
            legalIssues: ["书面同意"]
          },
          engine: "mock-model"
        };
      }
    }
  });

  const result = await service.rewrite({
    question: "这个能转吗？",
    files: [{ jurisdiction: "cn" }, { jurisdiction: "us" }]
  });

  assert.match(result.query, /合同权益转让是否需要出租人书面同意/);
  assert.match(result.query, /这个能转吗/);
  assert.equal(result.status, "rewritten");
  assert.equal(result.engine, "mock-model");
  assert.equal(result.queries.length, 3);
  assert.deepEqual(result.queryPlan.entities, ["承租人", "出租人"]);
  assert.deepEqual(result.jurisdictionCounts, { cn: 1, us: 1 });
});

test("legal query rewrite service falls back to original question when model is unavailable", async () => {
  const service = createLegalQueryRewriteService({ now: () => "2026-07-09T00:00:00.000Z" });
  const result = await service.rewrite({
    question: "是否违约？",
    files: [{ jurisdiction: "us" }]
  });

  assert.match(result.query, /是否违约/);
  assert.deepEqual(result.queries, ["是否违约？"]);
  assert.equal(result.status, "fallback");
  assert.equal(result.engine, "local");
  assert.deepEqual(result.jurisdictionCounts, { cn: 0, us: 1 });
  assert.equal(result.queryExpansionApplied, false);
});

test("legal query rewrite service summarizes unknown jurisdiction as Chinese law for compatibility", () => {
  assert.deepEqual(summarizeJurisdictions([{ jurisdiction: "us" }, { jurisdiction: "" }]), { cn: 1, us: 1 });
});

test("legal query rewrite service builds a generic semantic query from the structured plan", async () => {
  const service = createLegalQueryRewriteService({
    now: () => "2026-07-09T00:00:00.000Z",
    legalQueryRewriter: {
      rewriteQuestion: async () => ({
        rewrittenQuestion: "美元基金投资中国人工智能公司的美国法限制",
        queryPlan: {
          entities: ["美元基金", "中国人工智能公司"],
          relations: ["股权投资"],
          jurisdictions: ["美国", "中国"],
          legalIssues: ["禁止性规定", "申报义务"]
        },
        engine: "mock-model"
      })
    }
  });

  const result = await service.rewrite({
    question: "美元基金投资中国 AI 公司有哪些问题？",
    files: [{ jurisdiction: "us" }]
  });

  assert.match(result.query, /美元基金投资中国 AI 公司有哪些问题/);
  assert.ok(result.queries.some((query) => query.includes("股权投资")));
  assert.ok(result.queries.some((query) => query.includes("申报义务")));
  assert.equal(result.queryExpansionApplied, true);
});

test("legal retrieval query builder keeps original and rewritten questions as independent routes", () => {
  const queries = buildRetrievalQueries({
    question: "美国机构投资具身智能有啥问题？",
    rewrittenQuestion: "美国机构投资具身智能的限制",
    queryPlan: { entities: ["美国机构", "具身智能公司"], relations: ["投资"] }
  });

  assert.equal(queries[0], "美国机构投资具身智能有啥问题？");
  assert.equal(queries[1], "美国机构投资具身智能的限制");
  assert.match(queries[2], /美国机构 具身智能公司 投资/);
});

test("legal query plan normalization drops invalid values without domain assumptions", () => {
  assert.deepEqual(normalizeQueryPlan({
    entities: ["甲方", ""],
    relations: "转让",
    legalIssues: ["违约责任"]
  }), {
    entities: ["甲方"],
    relations: [],
    jurisdictions: [],
    legalIssues: ["违约责任"],
    documentHints: [],
    ambiguities: []
  });
});
