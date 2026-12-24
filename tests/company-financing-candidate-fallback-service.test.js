"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createCompanyFinancingCandidateFallbackService,
  recoverCompanyDraftFinancingFromCandidate
} = require("../company/company-financing-candidate-fallback-service.js");
const { createCompanyIngestCandidate } = require("../company/ingest-candidate-contract.js");

function material(overrides = {}) {
  return {
    companyName: "昉擎科技",
    companyIngestCandidate: createCompanyIngestCandidate({
      companyName: "昉擎科技",
      source: {
        url: "https://example.com/funding",
        title: "昉擎科技完成A1轮融资",
        text: "昉擎科技完成A1轮融资，本轮由徐汇资本、中金资本参与投资。"
      },
      financing: {
        date: "2026年8月3日",
        round: "A-1轮",
        amount: "",
        investors: "徐汇资本、中金资本"
      }
    }),
    ...overrides
  };
}

test("structured radar candidate recovers current financing and history without another model call", () => {
  const service = createCompanyFinancingCandidateFallbackService();
  const current = service.recover({ field: { name: "本轮融资" }, material: material() });
  const history = service.recover({ field: { name: "融资历史" }, material: material() });

  assert.match(current.text, /2026年8月3日/);
  assert.match(current.text, /A-1轮/);
  assert.match(current.text, /徐汇资本、中金资本/);
  assert.equal(current.formatted.rounds.length, 1);
  assert.equal(history.formatted.rounds.length, 1);
  assert.equal(history.fieldRecovery.kind, "structured_financing_radar_candidate");
});

test("structured radar candidate recovers a first financing round without inventing its stage", () => {
  const service = createCompanyFinancingCandidateFallbackService();
  const firstRound = material();
  firstRound.companyIngestCandidate.source.title = "昉擎科技完成首轮融资";
  firstRound.companyIngestCandidate.source.text = "昉擎科技完成首轮融资，投后估值超过3亿元。";
  firstRound.companyIngestCandidate.financing.round = "首轮融资";
  firstRound.companyIngestCandidate.financing.investors = "";

  const current = service.recover({ field: { name: "本轮融资" }, material: firstRound });
  const history = service.recover({ field: { name: "融资历史" }, material: firstRound });

  assert.equal(current.formatted.rounds[0].round, "首轮融资");
  assert.equal(history.formatted.rounds[0].round, "首轮融资");
  assert.doesNotMatch(current.text, /种子轮|天使轮/);
});

test("structured radar fallback rejects a candidate for another company", () => {
  const service = createCompanyFinancingCandidateFallbackService();
  const result = service.recover({
    field: { name: "本轮融资" },
    material: material({ companyName: "其他公司" })
  });

  assert.equal(result, null);
});

test("structured radar fallback does not publish a candidate round that conflicts with source rounds", () => {
  const service = createCompanyFinancingCandidateFallbackService();
  const conflicting = material();
  conflicting.companyIngestCandidate.financing.round = "战略投资";

  assert.equal(service.recover({ field: { name: "本轮融资" }, material: conflicting }), null);
});

test("structured radar fallback only handles financing fields", () => {
  const service = createCompanyFinancingCandidateFallbackService();
  assert.equal(service.recover({ field: { name: "CEO" }, material: material() }), null);
});

test("structured radar recovery patches only missing financing sections on a retained draft", () => {
  const result = recoverCompanyDraftFinancingFromCandidate({
    draft: {
      id: "draft_1",
      type: "公司",
      title: "昉擎科技",
      sections: { 核心业务: "芯片设计" },
      formattedSections: {}
    },
    candidate: {
      companyName: "昉擎科技",
      financingDate: "2026年8月3日",
      round: "首轮融资",
      sourceUrl: "https://example.com/funding",
      sourceTitle: "昉擎科技完成首轮融资",
      sourceText: "昉擎科技完成首轮融资。"
    }
  });

  assert.equal(result.changed, true);
  assert.deepEqual(result.recoveredSections.sort(), ["本轮融资", "融资历史"].sort());
  assert.equal(result.draft.sections.核心业务, "芯片设计");
  assert.match(result.draft.sections.本轮融资, /首轮融资/);
  assert.match(result.draft.sections.融资历史, /首轮融资/);
});

test("structured radar recovery fills a missing date without replacing valid financing facts", () => {
  const existing = {
    kind: "financingData",
    section: "本轮融资",
    rounds: [{
      date: "",
      round: "A-1轮",
      amount: "数千万元",
      equityInvestors: "徐汇资本"
    }]
  };
  const result = recoverCompanyDraftFinancingFromCandidate({
    draft: {
      id: "draft_date",
      type: "公司",
      title: "昉擎科技",
      sections: { 本轮融资: "已有融资信息" },
      formattedSections: { 本轮融资: existing }
    },
    candidate: {
      companyName: "昉擎科技",
      financingDate: "2026年8月3日",
      round: "A-1轮",
      amount: "数千万元",
      investors: "徐汇资本、中金资本",
      sourceUrl: "https://example.com/funding",
      sourceTitle: "昉擎科技完成A1轮融资",
      sourceText: "昉擎科技完成A1轮融资。"
    }
  });

  assert.equal(result.changed, true);
  assert.equal(result.draft.formattedSections.本轮融资.rounds[0].date, "2026年8月3日");
  assert.equal(result.draft.formattedSections.本轮融资.rounds[0].amount, "数千万元");
  assert.equal(result.draft.formattedSections.本轮融资.rounds[0].equityInvestors, "徐汇资本");
});
