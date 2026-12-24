const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mergeCandidates,
  shouldAutoIngestCandidate,
  buildCandidatePublicPages,
  buildCandidateIngestText,
  inspectAutoIngestAdmission,
  inspectAutoIngestCandidateName,
  inspectCandidateSubjectConsistency,
  classifyRadarAutoIngestFailure,
  normalizeFinancingCandidateFields,
  cleanCell
} = require("../radar-company/auto-ingest-utils.js");

test("radar auto ingest utils preserve prior candidate status while merging", () => {
  const previous = [{
    companyName: "测试公司",
    sourceUrl: "https://example.com/news?id=1",
    autoIngestStatus: "failed",
    autoIngestDisposition: "final",
    autoIngestFailureCategory: "quality",
    autoIngestError: "old error",
    feishuNotifiedAt: "2026-06-22T00:00:00.000Z"
  }];
  const next = [{
    companyName: "测试公司",
    sourceUrl: "https://example.com/news?id=1",
    round: "A轮",
    amount: "数千万元"
  }];

  const merged = mergeCandidates(next, previous, 10);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].autoIngestStatus, "failed");
  assert.equal(merged[0].autoIngestError, "old error");
  assert.equal(merged[0].autoIngestDisposition, "final");
  assert.equal(merged[0].autoIngestFailureCategory, "quality");
  assert.equal(merged[0].feishuNotifiedAt, "2026-06-22T00:00:00.000Z");
});

test("radar candidate capacity limits active work separately from terminal history", () => {
  const active = Array.from({ length: 3 }, (_, index) => ({
    companyName: `活动公司${index}`,
    sourceUrl: `https://example.com/active-${index}`,
    workflow: { outcome: "pending" }
  }));
  const history = Array.from({ length: 3 }, (_, index) => ({
    companyName: `历史公司${index}`,
    sourceUrl: `https://example.com/history-${index}`,
    workflow: { outcome: index === 0 ? "published" : "failed" }
  }));

  const merged = mergeCandidates([...active, ...history], [], {
    activeLimit: 2,
    historyLimit: 2
  });

  assert.deepEqual(merged.map((candidate) => candidate.companyName), [
    "活动公司0", "活动公司1", "历史公司0", "历史公司1"
  ]);
});

test("rediscovery preserves confirmed semantics and hydrated evidence", () => {
  const previous = [{
    id: "stable_candidate",
    companyName: "星河智能",
    sourceUrl: "https://evidence.example.com/full",
    sourceText: "完整的融资来源正文",
    sourceTextRef: "radar-source://stable",
    sourceEvidenceHydrationStatus: "succeeded",
    investors: "星河资本",
    semanticNormalization: { status: "confirmed", reason: "ai-grounded", attempts: 1 },
    entityRouting: { status: "grounded", targetLibrary: "domestic", countryOrRegion: "中国" },
    workflow: { stage: "discovered", outcome: "pending" }
  }];
  const rediscovered = [{
    id: "new_candidate",
    companyName: "星河智能融资新闻",
    sourceUrl: "https://feed.example.com/item",
    sourceText: "短摘要",
    semanticNormalization: { status: "pending", reason: "ai-budget-exhausted" },
    workflow: { stage: "semantic_pending", outcome: "blocked" }
  }];
  rediscovered[0].sourceUrl = previous[0].sourceUrl;

  const [merged] = mergeCandidates(rediscovered, previous, 10);

  assert.equal(merged.id, "stable_candidate");
  assert.equal(merged.companyName, "星河智能");
  assert.equal(merged.semanticNormalization.status, "confirmed");
  assert.equal(merged.entityRouting.targetLibrary, "domestic");
  assert.equal(merged.sourceText, "完整的融资来源正文");
  assert.equal(merged.sourceTextRef, "radar-source://stable");
});

test("radar auto ingest never admits a rediscovered final failure", () => {
  const inspection = inspectAutoIngestAdmission({
    companyName: "失败公司",
    sourceUrl: "https://example.com/failure",
    autoIngestDisposition: "final",
    autoIngestStatus: "",
    autoIngestError: "证据不足"
  }, [], { lookbackDays: 30 }, () => null);

  assert.equal(inspection.ok, false);
  assert.equal(inspection.reason, "auto-ingest-final-disposition");
});

test("radar auto ingest utils dedupe renamed candidates by source url", () => {
  const previous = [{
    companyName: "10Beauty是美国一家智能美甲服务",
    sourceUrl: "https://www.itjuzi.com/investevent/14699908?from=rss",
    autoIngestStatus: "succeeded",
    autoIngestEntryId: "entry_10beauty",
    autoIngestAt: "2026-07-07T10:36:58.543Z"
  }];
  const next = [{
    companyName: "10Beauty",
    sourceUrl: "https://www.itjuzi.com/investevent/14699908",
    round: "B轮",
    amount: "2350万美元"
  }];

  const merged = mergeCandidates(next, previous, 10);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].companyName, "10Beauty");
  assert.equal(merged[0].autoIngestStatus, "succeeded");
  assert.equal(merged[0].autoIngestEntryId, "entry_10beauty");
});

test("rediscovery cannot rename and reopen a final failure without verified correction", () => {
  const previous = [{
    companyName: "Gravie2",
    sourceUrl: "https://www.itjuzi.com/investevent/14701741",
    autoIngestStatus: "failed",
    autoIngestDisposition: "final",
    autoIngestError: "公开证据不足"
  }];
  const next = [{
    companyName: "Gravie",
    sourceUrl: "https://www.itjuzi.com/investevent/14701741",
    sourceTitle: "Gravie获得F轮融资"
  }];

  const merged = mergeCandidates(next, previous, 10);

  assert.equal(merged[0].companyName, "Gravie2");
  assert.equal(merged[0].autoIngestStatus, "failed");
  assert.equal(merged[0].autoIngestDisposition, "final");
});

test("rediscovery preserves structured AI canonical name on a final failure", () => {
  const previous = [{
    companyName: "眺月科技已经",
    rawCompanyName: "眺月科技已经",
    sourceUrl: "https://www.itjuzi.com/investevent/14701768",
    autoIngestStatus: "failed",
    autoIngestDisposition: "final",
    candidateNameCorrection: {
      status: "corrected",
      canonicalName: "眺月科技",
      confidence: 1
    }
  }];
  const next = [{
    companyName: "眺月科技已经",
    rawCompanyName: "眺月科技已经",
    sourceUrl: "https://www.itjuzi.com/investevent/14701768",
    sourceTitle: "眺月科技已经完成数百万元种子轮融资"
  }];

  const merged = mergeCandidates(next, previous, 10);

  assert.equal(merged[0].companyName, "眺月科技");
  assert.equal(merged[0].rawCompanyName, "眺月科技");
  assert.equal(merged[0].originalCompanyName, "眺月科技已经");
  assert.equal(merged[0].autoIngestStatus, "failed");
  assert.equal(merged[0].autoIngestDisposition, "final");
});

test("rediscovery preserves structured AI canonical name after candidate reopens", () => {
  const previous = [{
    companyName: "Gravie",
    rawCompanyName: "Gravie",
    originalCompanyName: "Gravie2",
    sourceUrl: "https://example.com/gravie-funding",
    candidateNameCorrection: {
      status: "corrected",
      canonicalName: "Gravie",
      confidence: 0.95
    }
  }];
  const next = [{
    companyName: "Gravie2",
    rawCompanyName: "Gravie2",
    sourceUrl: "https://example.com/gravie-funding",
    sourceTitle: "Gravie获得F轮融资"
  }];

  const merged = mergeCandidates(next, previous, 10);

  assert.equal(merged[0].companyName, "Gravie");
  assert.equal(merged[0].rawCompanyName, "Gravie");
  assert.equal(merged[0].originalCompanyName, "Gravie2");
  assert.equal(merged[0].autoIngestDisposition, "");
});

test("radar auto ingest rejects unrepaired descriptive fragments used as company names", () => {
  const config = { lookbackDays: 30, autoUpdateExisting: false };
  const findExistingCompany = () => null;
  const candidate = {
    companyName: "10Beauty是美国一家智能美甲服务",
    rawCompanyName: "10Beauty是美国一家智能美甲服务",
    sourceUrl: "https://www.itjuzi.com/investevent/14699908",
    financingDate: new Date().toISOString(),
    round: "B轮",
    amount: "2350万美元",
    investors: "Story Ventures",
    sourceTitle: "",
    sourceText: ""
  };

  const inspection = inspectAutoIngestCandidateName(candidate);
  assert.equal(inspection.ok, false);
  assert.match(inspection.reason, /描述短语|公司名像/);
  assert.equal(shouldAutoIngestCandidate(candidate, [], config, findExistingCompany), false);
});

test("radar auto ingest rejects unrepaired subject predicate company names", () => {
  const config = { lookbackDays: 30, autoUpdateExisting: false };
  const findExistingCompany = () => null;
  const candidate = {
    companyName: "多可机器人是工业场景的具身智能机器人",
    rawCompanyName: "多可机器人是工业场景的具身智能机器人",
    sourceUrl: "https://example.com/duoke",
    financingDate: new Date().toISOString(),
    round: "A轮",
    amount: "数千万元",
    investors: "测试资本",
    sourceTitle: "多可机器人完成新一轮融资",
    sourceText: "多可机器人是工业场景的具身智能机器人。"
  };

  const inspection = inspectAutoIngestCandidateName(candidate);
  assert.equal(inspection.ok, false);
  assert.match(inspection.reason, /描述短语|公司名像|融资新闻标题/);
  assert.equal(shouldAutoIngestCandidate(candidate, [], config, findExistingCompany), false);
});

test("radar auto ingest utils repairs shifted financing fields", () => {
  const candidate = normalizeFinancingCandidateFields({
    companyName: "FaceMind",
    round: "",
    amount: "Pre-A轮",
    investors: "数千万人民币",
    summary: "近日，FaceMind获得数千万人民币Pre-A轮融资，奇虎360、星连资本（Z基金）投资。"
  });

  assert.equal(candidate.round, "Pre-A轮");
  assert.equal(candidate.amount, "数千万人民币");
  assert.equal(candidate.investors, "");
});

test("radar auto ingest utils keeps valuation out of financing amount", () => {
  const candidate = normalizeFinancingCandidateFields({
    companyName: "新奥聚变",
    round: "首轮融资",
    amount: "",
    investors: "",
    sourceTitle: "新奥聚变完成首轮融资，超百亿估值助力氢硼聚变点亮第一盏灯",
    sourceText: [
      "近日，聚焦氢硼聚变的北京新奥聚变能源科技有限公司完成首轮（Pre-A）融资，投后估值106亿元，成为国内聚变领域估值最高的民营企业。",
      "本轮融资是新奥聚变首次对外融资，由龙芯创投领投，中科创星、经纬创投联合领投，鼎晖投资、凯辉基金、上汽恒旭资本、联想之星、招商致远、亦庄产投等跟投。"
    ].join("")
  });

  assert.equal(candidate.round, "首轮融资");
  assert.equal(candidate.amount, "");
  assert.equal(candidate.investors, "");
});

test("radar auto ingest keeps explicitly structured investors without extracting them from prose", () => {
  const candidate = normalizeFinancingCandidateFields({
    companyName: "星河智能",
    investors: "示例创投，测试资本领投",
    sourceText: "星河智能完成 A 轮融资。"
  });

  assert.equal(candidate.investors, "示例创投、测试资本");
});

test("radar auto ingest retains RSS candidate but blocks it until semantic AI review succeeds", () => {
  const candidate = {
    companyName: "星环聚能",
    sourceProvider: "IT桔子RSS",
    sourceUrl: "https://example.com/xinghuan",
    sourceTitle: "星环聚能完成 A 轮融资",
    sourceText: "星环聚能是一家聚变能源企业。本轮融资金额为数亿元。",
    summary: "星环聚能完成 A 轮融资",
    round: "A轮",
    amount: "数亿元",
    semanticNormalization: { status: "pending", warnings: ["等待 AI"] }
  };

  const inspection = inspectAutoIngestAdmission(candidate, [], { lookbackDays: 30 }, () => null);

  assert.equal(inspection.ok, false);
  assert.equal(inspection.reason, "semantic-normalization-pending");
  assert.match(inspection.detail, /等待 AI/);
});

test("radar auto ingest utils only retries due retrying candidates below attempt limit", () => {
  const config = { lookbackDays: 30, autoUpdateExisting: false, autoIngestMaxAttempts: 10 };
  const findExistingCompany = () => null;
  const base = {
    companyName: "测试公司",
    sourceUrl: "https://example.com/news",
    financingDate: new Date().toISOString(),
    round: "A轮",
    amount: "数千万元",
    investors: "测试资本",
    sourceText: "测试公司是一家面向企业客户提供知识管理平台的公司。近日，测试公司完成A轮数千万元融资，本轮由测试资本领投。",
    autoIngestStatus: "retrying"
  };

  assert.equal(shouldAutoIngestCandidate({
    ...base,
    autoIngestAttempts: 1,
    autoIngestNextRetryAt: new Date(Date.now() + 60_000).toISOString()
  }, [], config, findExistingCompany), false);

  assert.equal(shouldAutoIngestCandidate({
    ...base,
    autoIngestAttempts: 1,
    autoIngestNextRetryAt: new Date(Date.now() - 60_000).toISOString()
  }, [], config, findExistingCompany), true);

  assert.equal(shouldAutoIngestCandidate({
    ...base,
    autoIngestAttempts: 10,
    autoIngestNextRetryAt: new Date(Date.now() - 60_000).toISOString()
  }, [], config, findExistingCompany), false);
});

test("radar auto ingest utils build stable ingest text and compact cells", () => {
  assert.equal(cleanCell(" A\n  B\tC "), "A B C");
  assert.match(buildCandidateIngestText({
    companyName: "测试公司",
    financingDate: "2026-06-22",
    round: "A轮",
    amount: "数千万元",
    investors: "测试资本",
    sourceUrl: "https://example.com"
  }), /公司名称：测试公司\n融资日期：2026-06-22/);
});

test("radar auto ingest utils builds source url as public page evidence", () => {
  const pages = buildCandidatePublicPages({
    companyName: "测试公司",
    summary: "测试公司是一家面向企业客户提供知识管理平台的公司。",
    sourceUrl: "https://www.itjuzi.com/investevent/14699908",
    sourceTitle: "测试公司获得数千万元A轮融资",
    sourceText: "测试公司是一家面向企业客户提供知识管理平台的公司。近日，测试公司完成A轮数千万元融资。"
  });

  assert.equal(pages.length, 1);
  assert.equal(pages[0].url, "https://www.itjuzi.com/investevent/14699908");
  assert.equal(pages[0].title, "测试公司获得数千万元A轮融资");
  assert.match(pages[0].rawText, /来源链接：https:\/\/www\.itjuzi\.com\/investevent\/14699908/);
});

test("radar auto ingest utils allows likely English brand aliases", () => {
  assert.deepEqual(inspectCandidateSubjectConsistency({
    companyName: "Popi.art",
    summary: "Popi AI是一家AI创作工具开发商，近日完成融资。"
  }), {
    ok: true,
    subject: "Popi AI"
  });
});

test("radar auto ingest text omits disclosure placeholders and no-evidence notes", () => {
  const text = buildCandidateIngestText({
    companyName: "九尾能源",
    financingDate: "",
    round: "天使轮",
    amount: "1000万",
    investors: "未披露",
    industry: "城市能源生活生态服务商",
    sourceUrl: "https://www.itjuzi.com/investevent/14699747",
    sourceText: "九尾能源是一家城市能源生活生态服务商。近日完成天使轮1000万融资。公司名称：九尾能源 系统已找到候选 URL，但未获得可直接引用的网页正文。请只生成待补充的条目框架，各栏目写“当前来源未找到相关可确认信息，需补充材料或人工核验。”。"
  });

  assert.match(text, /融资轮次：天使轮/);
  assert.match(text, /来源新闻正文：\n九尾能源是一家城市能源生活生态服务商。/);
  assert.doesNotMatch(text, /投资方：未披露/);
  assert.doesNotMatch(text, /未获得可直接引用的网页正文|只生成待补充|当前来源未找到/);
});

test("radar auto ingest utils keeps transient failures retryable", () => {
  assert.equal(classifyRadarAutoIngestFailure("主服务不可用，未调用入库接口：健康检查 HTTP 503").retryable, true);
  assert.equal(classifyRadarAutoIngestFailure("fetch failed: ECONNRESET").retryable, true);
  assert.equal(classifyRadarAutoIngestFailure("入库接口 HTTP 502: Bad Gateway").retryable, true);
});

test("rediscovery matches semantic identity while retaining immutable storage key and execution history", () => {
  const previous = [{
    storageKey: "original-record-key", id: "candidate-original", companyName: "测试公司",
    sourceUrl: "https://example.com/funding", autoIngestJobId: "existing-job",
    autoIngestAttempts: 2, autoIngestDraftId: "saved-body", autoIngestStatus: "running"
  }];
  const next = [{ companyName: "测试公司", sourceUrl: "https://example.com/funding", sourceText: "new evidence" }];
  const merged = mergeCandidates(next, previous, 10);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].storageKey, "original-record-key");
  assert.equal(merged[0].id, "candidate-original");
  assert.equal(merged[0].autoIngestJobId, "existing-job");
  assert.equal(merged[0].autoIngestAttempts, 2);
  assert.equal(merged[0].autoIngestDraftId, "saved-body");
  assert.equal(merged[0].sourceText, "new evidence");
});

test("rediscovery of a verified canonical name reuses the original record location", () => {
  const previous = [{
    storageKey: "old-name-location", companyName: "Gravie2", sourceUrl: "https://example.com/gravie",
    candidateNameCorrection: { status: "corrected", canonicalName: "Gravie", confidence: 0.95 },
    autoIngestAttempts: 2
  }];
  const merged = mergeCandidates([{ companyName: "Gravie", sourceUrl: "https://example.com/gravie" }], previous, 10);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].companyName, "Gravie");
  assert.equal(merged[0].storageKey, "old-name-location");
  assert.equal(merged[0].autoIngestAttempts, 2);
});

test("clearing retry status cannot bypass the historical attempt limit", () => {
  const result = inspectAutoIngestAdmission({
    companyName: "测试公司", sourceUrl: "https://example.com/funding", autoIngestStatus: "", autoIngestAttempts: 2
  }, [], { autoIngestMaxAttempts: 2 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "retry-attempts-exhausted");
});
