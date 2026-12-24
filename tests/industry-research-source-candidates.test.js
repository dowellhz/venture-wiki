const test = require("node:test");
const assert = require("node:assert/strict");
const {
  collectIndustryResearchSourceCandidates,
  verifiedIndustryResearchPages
} = require("../report/industry-research-source-candidates.js");

test("formal references are fetched before model research traces", () => {
  const candidates = collectIndustryResearchSourceCandidates({
    report: [
      "# 正文",
      "补充链接：https://example.com/body",
      "# 参考来源",
      "- [vLLM](https://docs.vllm.ai/)"
    ].join("\n"),
    sources: [
      { title: "无关搜索结果", url: "https://example.com/noise" },
      { title: "重复正式引用", url: "https://docs.vllm.ai/" }
    ]
  });

  assert.deepEqual(candidates.map((source) => source.url), [
    "https://docs.vllm.ai/",
    "https://example.com/noise",
    "https://example.com/body"
  ]);
  assert.equal(candidates[0].candidateOrigin, "formal_reference");
});

test("candidate collection supports href and link fields and ignores empty values", () => {
  const candidates = collectIndustryResearchSourceCandidates({
    sources: [
      { href: "https://example.com/href" },
      { link: "https://example.com/link" },
      { url: "" }
    ]
  });

  assert.deepEqual(candidates.map((source) => source.url || source.href || source.link), [
    "https://example.com/href",
    "https://example.com/link"
  ]);
});

test("verified pages require fetched content and a fingerprint", () => {
  assert.deepEqual(verifiedIndustryResearchPages([
    { url: "https://example.com/ok", fetchStatus: "fetched", contentHash: "hash", rawText: "body" },
    { url: "https://example.com/empty", fetchStatus: "fetched", contentHash: "hash", rawText: "" },
    { url: "https://example.com/failed", fetchStatus: "failed", contentHash: "hash", rawText: "body" }
  ]).map((page) => page.url), ["https://example.com/ok"]);
});
