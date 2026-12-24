"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCompanyIntroFactNormalizer } = require("../text/company-intro-fact-normalizer.js");

function createNormalizer() {
  return createCompanyIntroFactNormalizer({
    noEvidenceText: "无证据",
    dedupeSentences: (items) => [...new Set(items)],
    matchSourceCitations: (text) => text.match(/\[来源\]/g) || [],
    splitIntroSentences: (text) => String(text).split(/[。\n]/).filter(Boolean),
    normalizeCompanyIntroLine: (line) => line.trim(),
    isCompanyIntroNoiseLine: (line) => line.includes("噪声"),
    buildIntroParagraphs: (items) => items
  });
}

test("company intro normalizer canonicalizes headings and removes missing fields", () => {
  const normalizer = createNormalizer();
  assert.equal(normalizer.isCompanyIntroTemplateHeading("9. 公司基本信息"), true);
  assert.equal(normalizer.normalizeCompanyIntroTemplateHeading("9. 公司基本信息"), "2. 公司基本信息");
  assert.equal(normalizer.normalizeCompanyIntroTemplateField("公司基本信息：成立时间：2020年", "2. 公司基本信息"), "成立时间：2020年");
  assert.equal(normalizer.normalizeCompanyIntroTemplateField("总部：暂无", "2. 公司基本信息"), "");
  assert.equal(normalizer.isMissingIntroField("未披露。"), true);
});

test("company intro normalizer keeps company facts and rejects transaction/source dumps", () => {
  const normalizer = createNormalizer();
  assert.equal(normalizer.isCompanyIntroFact("星辰天合是一家专注数据存储的公司", "星辰天合"), true);
  assert.equal(normalizer.isCompanyIntroFact("星辰天合投资完成后享有优先清算权", "星辰天合"), false);
  assert.equal(normalizer.isTransactionTermsIntro("主要条款：优先清算权及反稀释安排"), true);
  assert.equal(normalizer.isSourceDumpCompanyIntro("记者报道 [来源] [来源]"), true);
  assert.equal(normalizer.buildCompanyIntroFromSourceFacts("星辰天合成立于2015年。噪声。星辰天合推出存储产品。", "星辰天合"), "星辰天合成立于2015年\n\n星辰天合推出存储产品");
  assert.equal(normalizer.escapeRegExp("a+b?"), "a\\+b\\?");
});
