"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("company financial table smoke parses explicit options", async () => {
  const { readOptions } = await import("../scripts/smoke-company-financial-tables.mjs");

  const options = readOptions([
    "--entry", "entry_company",
    "--min-tables", "5",
    "--expect-title", "按解决方案划分的收入",
    "--expect-title", "经营指标",
    "--expect-cell", "收入 166,841"
  ], {
    WIKI_SMOKE_URL: "http://example.test/",
    WIKI_SMOKE_PASSWORD: "secret"
  });

  assert.equal(options.baseUrl, "http://example.test");
  assert.equal(options.entryId, "entry_company");
  assert.equal(options.minTables, 5);
  assert.deepEqual(options.expectedTitles, ["按解决方案划分的收入", "经营指标"]);
  assert.deepEqual(options.expectedCells, ["收入 166,841"]);
});

test("company financial table smoke flags missing API financial section", async () => {
  const { evaluateFinancialApiCompleteness } = await import("../scripts/smoke-company-financial-tables.mjs");

  const result = evaluateFinancialApiCompleteness({
    id: "entry_company",
    type: "公司",
    sections: {}
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.includes("financial section is missing"));
  assert.ok(result.failures.some((failure) => /structured table count/.test(failure)));
});

test("company financial table smoke parses API financial text into structured tables", async () => {
  const { evaluateFinancialApiCompleteness } = await import("../scripts/smoke-company-financial-tables.mjs");

  const result = evaluateFinancialApiCompleteness({
    id: "entry_company",
    type: "公司",
    sections: {
      财务与经营数据: [
        "收入利润表",
        "| 指标 | 2023年 | 2024年 |",
        "| --- | --- | --- |",
        "| 收入 | 166,841 | 172,484 |",
        "| 毛利 | 92,407 | 109,854 |",
        "",
        "经营指标",
        "| 指标 | 2024年 |",
        "| --- | --- |",
        "| 客户数量 | 535 |"
      ].join("\n")
    }
  }, { minTables: 2 });

  assert.equal(result.ok, true);
  assert.equal(result.parsedStructuredTables, 2);
  assert.equal(result.parsedStructuredRows, 3);
  assert.equal(result.structuredTables, 0);
});

test("company financial table smoke accepts rendered financial tables", async () => {
  const { evaluateFinancialTableDomSnapshot } = await import("../scripts/smoke-company-financial-tables.mjs");

  const result = evaluateFinancialTableDomSnapshot({
    sectionFound: true,
    tableCount: 5,
    titles: ["按解决方案划分的收入", "毛利率（按产品类别）", "经营指标"],
    cellText: "收入 166,841 172,484 客户数量（期末） 490 535 经营活动现金流净额 (152,600)",
    rawMarkdownTableText: false,
    malformedTables: []
  }, {
    minTables: 5,
    expectedTitles: ["经营指标"],
    expectedCells: ["收入 166,841", "客户数量（期末） 490"]
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test("company financial table smoke rejects raw markdown and malformed tables", async () => {
  const { evaluateFinancialTableDomSnapshot } = await import("../scripts/smoke-company-financial-tables.mjs");

  const result = evaluateFinancialTableDomSnapshot({
    sectionFound: true,
    tableCount: 1,
    titles: ["收入"],
    cellText: "收入 166,841",
    rawMarkdownTableText: true,
    malformedTables: [{ index: 0, counts: [4, 3] }]
  }, {
    minTables: 2,
    expectedTitles: ["经营指标"],
    expectedCells: ["客户数量（期末）"]
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => /below 2/.test(failure)));
  assert.ok(result.failures.some((failure) => /raw markdown/.test(failure)));
  assert.ok(result.failures.some((failure) => /expected table title missing/.test(failure)));
  assert.ok(result.failures.some((failure) => /expected table cell text missing/.test(failure)));
  assert.ok(result.failures.some((failure) => /malformed financial tables/.test(failure)));
});

test("company financial table smoke picks first directory company with financial section", async () => {
  const { pickFinancialSmokeCandidate } = await import("../scripts/smoke-company-financial-tables.mjs");
  const requested = [];
  const context = {
    request: {
      get: async (route) => {
        requested.push(route);
        if (route.startsWith("/api/wiki-directory/entries?")) {
          return okJson({
            ok: true,
            page: {
              entries: [
                { id: "entry_without_financial", type: "公司", title: "无财务" },
                { id: "entry_with_financial", type: "公司", title: "有财务" }
              ]
            }
          });
        }
        if (route.includes("entry_without_financial")) {
          return okJson({ ok: true, entry: { id: "entry_without_financial", type: "公司", sections: {} } });
        }
        return okJson({
          ok: true,
          entry: {
            id: "entry_with_financial",
            type: "公司",
            title: "有财务",
            sections: {
              财务与经营数据: "| 指标 | 2025 |\n| --- | --- |\n| 收入 | 100 |"
            }
          }
        });
      }
    }
  };

  const candidate = await pickFinancialSmokeCandidate(context, { candidateLimit: 2 });

  assert.equal(candidate.id, "entry_with_financial");
  assert.equal(candidate.source, "directory");
  assert.equal(requested.length, 3);
});

test("company financial table smoke surfaces directory auth failures", async () => {
  const { pickFinancialSmokeCandidate } = await import("../scripts/smoke-company-financial-tables.mjs");
  const context = {
    request: {
      get: async () => ({
        ok: () => false,
        status: () => 401,
        json: async () => ({ ok: false, error: "unauthorized" })
      })
    }
  };

  await assert.rejects(
    () => pickFinancialSmokeCandidate(context, { candidateLimit: 2 }),
    /wiki directory entries requires authentication/
  );
});

function okJson(payload) {
  return {
    ok: () => true,
    json: async () => payload
  };
}
