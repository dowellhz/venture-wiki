const assert = require("node:assert/strict");
const test = require("node:test");
const { createEntryPostPublishHooks } = require("../entry/entry-post-publish-hooks.js");
const { normalizeCompanyDirectoryClassification } = require("../shared/company-directory-classification.js");

test("post publish hooks skip non-company entries", async () => {
  let extracted = false;
  const hooks = createEntryPostPublishHooks({
    extractCompanyCeoNames: async () => {
      extracted = true;
      return [];
    }
  });

  const result = await hooks.runEntryPostPublishHooks({
    state: { entries: [] },
    entry: { id: "person1", type: "人物", title: "张三" }
  });

  assert.equal(extracted, false);
  assert.deepEqual(result, { relatedEntries: [], relatedJobs: [], errors: [] });
});

test("post publish hooks enqueue Deep Research for a person with resolved company context", async () => {
  const person = {
    id: "person1",
    type: "人物",
    title: "孙天祥",
    personProfile: {
      currentCompanies: ["Analemma"],
      companyRelations: [{ companyEntryId: "company1", companyName: "Analemma", role: "创始人兼 CEO" }]
    }
  };
  const company = { id: "company1", type: "公司", title: "Analemma" };
  const hooks = createEntryPostPublishHooks({
    enqueuePersonCeoEnrichmentJobs: async ({ persons, company: target }) => {
      assert.equal(persons[0], person);
      assert.equal(target, company);
      return [{ jobId: "job_person1_company1" }];
    }
  });

  const result = await hooks.runEntryPostPublishHooks({
    state: { entries: [person, company] },
    entry: person,
    context: { actor: "测试用户" }
  });

  assert.deepEqual(result.relatedJobs, [{ jobId: "job_person1_company1" }]);
  assert.deepEqual(result.errors, []);
});

test("post publish hooks skip US company entries", async () => {
  let extracted = false;
  const hooks = createEntryPostPublishHooks({
    extractCompanyCeoNames: async () => {
      extracted = true;
      return ["Jane Doe"];
    }
  });

  const result = await hooks.runEntryPostPublishHooks({
    state: { entries: [] },
    entry: {
      id: "us_1",
      type: "公司",
      title: "US AI",
      origin: "us_company_radar",
      tags: ["US雷达"]
    }
  });

  assert.equal(extracted, false);
  assert.deepEqual(result, { relatedEntries: [], relatedJobs: [], errors: [] });
});

test("post publish hooks skip disposable smoke companies", async () => {
  let classificationCalls = 0;
  let remediationCalls = 0;
  const hooks = createEntryPostPublishHooks({
    classifyCompanyDirectory: async () => { classificationCalls += 1; },
    enqueueCompanyProfileRemediation: async () => { remediationCalls += 1; }
  });

  const result = await hooks.runEntryPostPublishHooks({
    entry: {
      id: "entry_smoke_hooks",
      type: "公司",
      title: "Smoke Fixture hooks",
      tags: ["公司", "smoke-fixture"]
    }
  });

  assert.deepEqual(result, { relatedEntries: [], relatedJobs: [], errors: [] });
  assert.equal(classificationCalls, 0);
  assert.equal(remediationCalls, 0);
});

test("post publish hooks upsert CEO persons and enqueue enrichment", async () => {
  const state = { entries: [{ id: "entry1", type: "公司", title: "测试公司" }] };
  const hooks = createEntryPostPublishHooks({
    extractCompanyCeoNames: async (company, context) => {
      assert.equal(company.title, "测试公司");
      assert.equal(context.actor, "tester");
      return ["李四"];
    },
    upsertCeoPersonsForCompany: (targetState, _company, options) => {
      assert.equal(options.includeTeam, false);
      assert.equal(targetState, state);
      assert.deepEqual(options.ceoNames, ["李四"]);
      return {
        changed: true,
        persons: [{
          id: "person1",
          type: "人物",
          title: "李四",
          personProfile: { companyRelations: [{ companyEntryId: "entry1", companyName: "测试公司", role: "CEO" }] }
        }]
      };
    },
    enqueuePersonCeoEnrichmentJobs: async ({ persons, company, actor }) => {
      assert.equal(actor, "tester");
      assert.equal(company.id, "entry1");
      return persons.map((person) => ({ jobId: `job_${person.id}`, personId: person.id }));
    }
  });

  const result = await hooks.runEntryPostPublishHooks({
    state,
    entry: { id: "entry1", type: "公司", title: "测试公司" },
    context: { actor: "tester" }
  });

  assert.equal(result.relatedEntries[0].id, "person1");
  assert.deepEqual(result.relatedJobs, [{ jobId: "job_person1", personId: "person1" }]);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(state.entries[0].peopleLinks.map((link) => [link.personEntryId, link.personName, link.role]), [["person1", "李四", "CEO"]]);
});

test("non-person profile remediation does not repeat CEO extraction or person search", async () => {
  let extractionCalls = 0;
  let enrichmentCalls = 0;
  const company = { id: "entry1", type: "公司", title: "测试公司" };
  const hooks = createEntryPostPublishHooks({
    extractCompanyCeoNames: async () => { extractionCalls += 1; return ["李四"]; },
    enqueuePersonCeoEnrichmentJobs: async () => { enrichmentCalls += 1; return []; }
  });

  await hooks.runEntryPostPublishHooks({
    state: { entries: [company] },
    entry: company,
    context: {
      remediationPlan: {
        planId: "business-repair",
        targetFields: ["business.products"],
        targetSections: ["产品与服务"]
      }
    }
  });

  assert.equal(extractionCalls, 0);
  assert.equal(enrichmentCalls, 0);
});

test("targeted non-leadership publish does not repeat CEO extraction", async () => {
  let extractionCalls = 0;
  const company = { id: "entry_targeted", type: "公司", title: "定向更新公司" };
  const hooks = createEntryPostPublishHooks({
    extractCompanyCeoNames: async () => { extractionCalls += 1; return []; }
  });

  await hooks.runEntryPostPublishHooks({
    state: { entries: [company] },
    entry: company,
    context: { targetFields: ["技术与产品壁垒", "竞争格局与差异化"] }
  });

  assert.equal(extractionCalls, 0);
});

test("post publish hooks enqueue profile remediation without blocking publication", async () => {
  const auditEvents = [];
  const remediationCalls = [];
  const company = {
    id: "entry_profile_1",
    type: "公司",
    title: "待补全公司",
    companyProfileQuality: {
      blocking: false,
      warnings: [{ code: "weak_ceo_evidence" }]
    }
  };
  const hooks = createEntryPostPublishHooks({
    appendAuditEvent: async (...args) => auditEvents.push(args),
    enqueueCompanyProfileRemediation: async (payload) => {
      remediationCalls.push(payload);
      return { ok: true, jobId: "job_company_profile_1", status: "queued" };
    }
  });

  const result = await hooks.runEntryPostPublishHooks({
    state: { entries: [company] },
    entry: company,
    context: { actor: "自动发布" }
  });

  assert.equal(remediationCalls.length, 1);
  assert.equal(remediationCalls[0].context.actor, "自动发布");
  assert.deepEqual(result.relatedJobs, [{
    jobId: "job_company_profile_1",
    type: "company-profile-remediation",
    duplicate: false
  }]);
  assert.deepEqual(result.errors, []);
  assert.equal(auditEvents.some(([type]) => type === "entry.post_publish_hook.failed"), false);
});

test("profile remediation queue failure is audited but does not fail post publish hook", async () => {
  const auditEvents = [];
  const hooks = createEntryPostPublishHooks({
    appendAuditEvent: async (...args) => auditEvents.push(args),
    enqueueCompanyProfileRemediation: async () => {
      throw new Error("queue unavailable");
    }
  });
  const result = await hooks.runEntryPostPublishHooks({
    state: { entries: [] },
    entry: { id: "entry_profile_2", type: "公司", title: "队列失败公司" }
  });

  assert.deepEqual(result.errors, []);
  assert.equal(result.relatedJobs.length, 0);
  assert.ok(auditEvents.some(([type, detail]) => (
    type === "company.profile_v2.remediation_enqueue_failed"
    && detail.reason === "queue unavailable"
  )));
});

test("post publish hooks attach AI directory classification before persistence", async () => {
  const company = {
    id: "entry1",
    type: "公司",
    title: "测试公司",
    summary: "主营通用模型 API",
    sections: { 投资领域: "错误领域" },
    companyIntroData: { basicInfo: { 投资领域: "错误领域" } }
  };
  const state = { entries: [company], companyTaxonomy: [{ level1: "AI", level2: ["大模型"] }] };
  const classification = normalizeCompanyDirectoryClassification({
    method: "ai",
    model: "test-model",
    categories: [{ level1: "AI", level2: "大模型", confidence: 0.9 }]
  }, company, state.companyTaxonomy, { refreshSignatures: true });
  const hooks = createEntryPostPublishHooks({
    classifyCompanyDirectory: async (target, taxonomy, context) => {
      assert.equal(target, company);
      assert.equal(taxonomy, state.companyTaxonomy);
      assert.equal(context.actor, "tester");
      return classification;
    }
  });

  await hooks.runEntryPostPublishHooks({ state, entry: company, context: { actor: "tester" } });

  assert.equal(company.directoryCategoryClassification.categories[0].level2, "大模型");
  assert.equal(company.sections.投资领域, "AI / 大模型");
  assert.equal(company.companyIntroData.basicInfo.投资领域, "AI / 大模型");
});

test("post publish hooks can defer directory classification until the final entry shape", async () => {
  let classificationCalls = 0;
  const company = {
    id: "entry_deferred",
    type: "公司",
    title: "测试公司",
    summary: "中间态",
    sections: {}
  };
  const taxonomy = [{ level1: "AI", level2: ["大模型"] }];
  const hooks = createEntryPostPublishHooks({
    classifyCompanyDirectory: async (target) => {
      classificationCalls += 1;
      return normalizeCompanyDirectoryClassification({
        method: "ai",
        categories: [{ level1: "AI", level2: "大模型", confidence: 0.9 }]
      }, target, taxonomy, { refreshSignatures: true });
    }
  });

  await hooks.runEntryPostPublishHooks({
    state: { entries: [company], companyTaxonomy: taxonomy },
    entry: company,
    context: { deferCompanyDirectoryClassification: true }
  });
  assert.equal(classificationCalls, 0);

  company.summary = "最终的大模型 API 服务";
  await hooks.runCompanyDirectoryClassificationHook({
    state: { entries: [company], companyTaxonomy: taxonomy },
    company
  });

  assert.equal(classificationCalls, 1);
  assert.equal(company.directoryCategoryClassification.categories[0].level2, "大模型");
});

test("post publish hooks preserve investment fields and audit pending classification", async () => {
  const auditEvents = [];
  const company = {
    id: "entry1",
    type: "公司",
    title: "待分类公司",
    sections: { 投资领域: "机器人 / 无人系统", 核心业务: "智能船舶系统" },
    companyIntroData: { basicInfo: { 投资领域: "机器人 / 无人系统" } },
    directoryCategoryClassification: { method: "ai", categories: [] }
  };
  const hooks = createEntryPostPublishHooks({
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    classifyCompanyDirectory: async () => null
  });

  await hooks.runEntryPostPublishHooks({ state: { entries: [company] }, entry: company });

  assert.equal(company.sections.投资领域, "机器人 / 无人系统");
  assert.equal(company.companyIntroData.basicInfo.投资领域, "机器人 / 无人系统");
  assert.deepEqual(company.directoryCategoryClassification, { method: "ai", categories: [] });
  assert.equal(auditEvents[0].type, "company.directory_category_classification.pending");
  assert.match(auditEvents[0].detail.reason, /已保留原投资领域/);
});

test("post publish hook failures are audited and isolated", async () => {
  const auditEvents = [];
  const hooks = createEntryPostPublishHooks({
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    extractCompanyCeoNames: async () => {
      throw new Error("model unavailable");
    }
  });

  const result = await hooks.runEntryPostPublishHooks({
    state: { entries: [] },
    entry: { id: "entry1", type: "公司", title: "测试公司" },
    context: { actor: "tester" }
  });

  assert.equal(result.relatedEntries.length, 0);
  assert.equal(result.relatedJobs.length, 0);
  assert.equal(result.errors[0].reason, "model unavailable");
  const failure = auditEvents.find(({ type }) => type === "entry.post_publish_hook.failed");
  assert.equal(failure.type, "entry.post_publish_hook.failed");
  assert.equal(failure.detail.entryId, "entry1");
});

test("transactional publication retains CEO extraction failure as a recovery effect", async () => {
  const error = Object.assign(new Error("budget unavailable"), {
    code: "MODEL_BUDGET_UNAVAILABLE",
    retryable: true
  });
  const hooks = createEntryPostPublishHooks({
    extractCompanyCeoNames: async () => { throw error; }
  });
  const result = await hooks.runEntryPostPublishHooks({
    state: { entries: [] },
    entry: { id: "company", type: "公司", status: "已发布", title: "测试公司" },
    context: {
      deferExternalEffects: true,
      deferCompanyDirectoryClassification: true,
      radarBusinessTaskId: "radar-task"
    }
  });
  assert.deepEqual(result.deferredEffects[0], {
    kind: "ceo-recovery",
    initialFailure: {
      code: "MODEL_BUDGET_UNAVAILABLE",
      error: "budget unavailable",
      retryable: true
    }
  });
  assert.equal(result.deferredEffects[1].kind, "company-remediation");
});

test("ordinary publication keeps CEO extraction warning without creating an unbudgeted recovery task", async () => {
  const hooks = createEntryPostPublishHooks({
    extractCompanyCeoNames: async () => { throw new Error("model unavailable"); }
  });
  const result = await hooks.runEntryPostPublishHooks({
    state: { entries: [] },
    entry: { id: "company", type: "公司", status: "已发布", title: "普通公司" },
    context: { deferExternalEffects: true, deferCompanyDirectoryClassification: true }
  });
  assert.equal(result.errors[0].reason, "model unavailable");
  assert.deepEqual(result.deferredEffects.map(effect => effect.kind), ["company-remediation"]);
});

test("transactional approval prepares related entries but defers all external jobs", async () => {
  const company = { id: "company", type: "公司" };
  const hooks = createEntryPostPublishHooks({
    extractCompanyCeoNames: async () => ["CEO"],
    upsertCeoPersonsForCompany: () => ({ persons: [{ id: "person", type: "人物" }] }),
    syncPersonLinks: () => {},
    enqueuePersonCeoEnrichmentJobs: async () => assert.fail("must not enqueue before commit"),
    enqueueCompanyProfileRemediation: async () => assert.fail("must not remediate before commit")
  });
  const result = await hooks.runEntryPostPublishHooks({ entry: company, state: { entries: [] }, context: {
    deferExternalEffects: true, deferCompanyDirectoryClassification: true, remediationAttempt: 2,
    modelCallBudget: { reserve() {} }, checkpoint() {}, signal: new AbortController().signal,
    checkpointData: { privateArtifact: "must not enter a job payload" }
  } });
  assert.deepEqual(result.relatedEntries.map(entry => entry.id), ["person"]);
  assert.deepEqual(result.relatedJobs, []);
  assert.deepEqual(result.deferredEffects.map(effect => effect.kind), ["ceo-enrichment", "company-remediation"]);
  assert.equal(result.deferredEffects[1].context.remediationAttempt, 2);
  assert.deepEqual(Object.keys(result.deferredEffects[1].context).sort(),
    ["deferCompanyDirectoryClassification", "deferExternalEffects", "remediationAttempt"]);
  assert.doesNotThrow(() => structuredClone(result.deferredEffects));
});

test("cancelled CEO extraction never creates people or schedules further work", async () => {
  for (const returnsNames of [false, true]) {
    const controller = new AbortController();
    const error = new Error("approval cancelled");
    const hooks = createEntryPostPublishHooks({
      extractCompanyCeoNames: async () => { controller.abort(error); if (!returnsNames) throw error; return ["Alice"]; },
      upsertCeoPersonsForCompany: () => assert.fail("no people after cancellation"),
      enqueuePersonCeoEnrichmentJobs: async () => assert.fail("no enrichment after cancellation"),
      enqueueCompanyProfileRemediation: async () => assert.fail("no remediation after cancellation"),
      appendAuditEvent: async () => assert.fail("cancellation must not be reported as an optional hook failure")
    });
    await assert.rejects(hooks.runCompanyCeoHook({ company: { id: "company", type: "公司" },
      context: { signal: controller.signal, deferCompanyDirectoryClassification: true, deferExternalEffects: true } }), value => value === error);
  }
});

test("classification cancellation cannot apply a late result or enqueue its fallback", async () => {
  const controller = new AbortController(), company = { id: "company", type: "公司" };
  const hooks = createEntryPostPublishHooks({
    classifyCompanyDirectory: async () => { controller.abort(new Error("cancelled")); return null; },
    enqueueCompanyDirectoryClassificationRetry: async () => assert.fail("no fallback after cancellation")
  });
  await assert.rejects(hooks.runCompanyDirectoryClassificationHook({ company, context: { signal: controller.signal } }), /cancelled/);
  assert.equal(company.directoryCategoryStatus, undefined);
});
