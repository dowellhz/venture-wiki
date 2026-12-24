"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildAiEnhancedCompany, buildUsCompanyAiMaterial, buildUsCompanyAiSystemPrompt,
  compareUsCompanyMaterialPriority, isAbortError, signalWithTimeout
} = require("../us-company/profile-rebuild-ai.js");

test("US profile rebuild AI skips disabled and invalid generator results", async () => {
  const company = { id: "c1", title: "Acme", summary: "old" };
  assert.equal(await buildAiEnhancedCompany(company, [], [], {}), company);
  assert.equal(await buildAiEnhancedCompany(company, [], [], {
    ai: true, aiProfileService: { generateUsCompanyProfile: async () => null }
  }), company);
  assert.equal(await buildAiEnhancedCompany(company, [], [], {
    ai: true, aiProfileService: { generateUsCompanyProfile: async () => "invalid" }
  }), company);
});

test("US profile rebuild AI merges generated profile fields", async () => {
  const company = { id: "c1", title: "Acme", summary: "old", sections: {} };
  const contexts = [];
  const result = await buildAiEnhancedCompany(company, [{ title: "Source" }], [], {
    ai: true, targetSections: ["CEO"], context: { reportProgress() {} },
    aiProfileService: { generateUsCompanyProfile: async (input) => {
      contexts.push(input);
      return { summary: "new", sections: { CEO: "Alice" }, companyIntroData: { basicInfo: { CEO: "Alice" } } };
    } }
  });
  assert.equal(result.summary, "new");
  assert.equal(result.sections.CEO, "Alice");
  assert.equal(contexts[0].sources.length, 1);
  assert.deepEqual(contexts[0].context.targetSections, ["CEO"]);

  await buildAiEnhancedCompany(company, [], [], {
    ai: true,
    context: { targetSections: ["融资历史"] },
    aiProfileService: { generateUsCompanyProfile: async (input) => {
      assert.deepEqual(input.context.targetSections, ["融资历史"]);
      return {};
    } }
  });
});

test("US profile rebuild material combines structured, public and historical evidence", () => {
  const material = buildUsCompanyAiMaterial({
    nameEn: "Acme", website: "https://acme.test", summary: "Summary", oneLinerZh: "一句话",
    fundingDate: "2026", fundingRound: "Seed", fundingAmount: "$10M", investors: "Fund",
    sections: { CEO: "old", 自定义: "keep" }, companyIntroData: { basicInfo: { CEO: "Alice" } },
    sourceMaterials: [{ title: "Blog", url: "https://blog.test", text: "Blog text", sourceType: "media" }],
    sourceExcerpts: [{ sourceTitle: "Official", sourceUrl: "https://acme.test/about", excerpt: "Official text", sourceType: "official" }]
  }, [{ title: "News", url: "https://news.test", rawText: "News text" }], [{ snapshot: { summary: "old" } }, {}, { snapshot: { summary: "older" } }, { snapshot: { ignored: true } }]);
  assert.equal(material.title, "Acme");
  assert.equal(material.companyName, "Acme");
  assert.match(material.text, /US 雷达材料/);
  assert.match(material.text, /Official text/);
  assert.match(material.text, /\[S1\]/);
  assert.match(material.text, /原始URL：https:\/\/acme\.test\/about/);
  assert.equal(material.sources.some((source) => source.url === "https://news.test"), true);
  assert.match(material.text, /历史版本/);
  assert.equal(typeof material.generationInstructions, "string");
  assert.match(buildUsCompanyAiSystemPrompt(), /公司/);
});

test("US profile rebuild material dedupes source rows and keeps the richer original body", () => {
  const material = buildUsCompanyAiMaterial({
    title: "Acme",
    sourceMaterials: [{
      sourceTitle: "Acme source",
      sourceUrl: "https://acme.test/source",
      text: "short"
    }]
  }, [{
    id: "source_1",
    title: "Acme source",
    url: "https://acme.test/source",
    text: "This is the richer original source body."
  }], []);

  assert.equal(material.sources.length, 1);
  assert.equal(material.sources[0].id, "source_1");
  assert.equal(material.sources[0].url, "https://acme.test/source");
  assert.match(material.text, /This is the richer original source body/);
  assert.equal((material.text.match(/\[S1\]/g) || []).length, 1);
});

test("US profile rebuild material normalizes fallback source identities and text fields", () => {
  const material = buildUsCompanyAiMaterial({
    companyName: "Fallback Co",
    sourceMaterials: null,
    sourceExcerpts: [{ sourceId: "source_1", sourceTitle: "By id", searchSummary: "short" }]
  }, [
    { id: "source_1", sourcePath: "https://id.test", content: "longer content from id" },
    { sourceTitle: "By title", summary: "title summary" },
    { title: "Excerpt", url: "https://excerpt.test", excerpt: "excerpt body", type: "search" },
    { title: "Empty body", url: "https://empty.test" },
    { ignored: true }
  ], null);
  assert.equal(material.title, "Fallback Co");
  assert.equal(material.sources.length, 5);
  assert.match(material.text, /longer content from id/);
  assert.match(material.text, /title summary/);
  assert.match(material.text, /excerpt body/);
});

test("US profile rebuild material comparator ranks strength, type and title deterministically", () => {
  const official = { title: "Official", url: "https://acme.com", sourceType: "official", text: "company official product" };
  const weak = { title: "Weak", url: "https://random.test", sourceType: "search", text: "snippet" };
  assert.equal(compareUsCompanyMaterialPriority(official, weak) < 0, true);
  assert.equal(Math.sign(compareUsCompanyMaterialPriority({ title: "A" }, { title: "B" })), -1);
  assert.equal(compareUsCompanyMaterialPriority({}, {}), 0);
});

test("US profile rebuild abort helpers recognize aborts and detach parent listeners", async () => {
  assert.equal(isAbortError(Object.assign(new Error("stop"), { name: "AbortError" })), true);
  assert.equal(isAbortError(new Error("timeout after 1ms")), true);
  assert.equal(isAbortError(new Error("ordinary")), false);
  const parent = new AbortController();
  const request = signalWithTimeout(parent.signal, 1000);
  parent.abort(new Error("parent stopped"));
  assert.equal(request.signal.aborted, true);
  request.clear();
  const timed = signalWithTimeout(null, 1);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(timed.signal.aborted, true);
  timed.clear();
  const alreadyAborted = new AbortController();
  alreadyAborted.abort(new Error("already stopped"));
  const inherited = signalWithTimeout(alreadyAborted.signal, 1000);
  assert.equal(inherited.signal.aborted, true);
  inherited.clear();
});
