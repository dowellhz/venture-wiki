const test = require("node:test");
const assert = require("node:assert/strict");
const { applyLintPatchToState, mapSectionToBasicInfoField } = require("../quality/wiki-lint-patch-applier.js");

test("lint patch applier updates summary and sections", () => {
  const state = {
    entries: [{
      id: "entry1",
      summary: "旧摘要",
      sections: { CEO: "张三" }
    }]
  };

  const result = applyLintPatchToState(state, {
    targetId: "entry1",
    operations: [{
      op: "replace",
      path: "summary",
      before: "旧摘要",
      after: "测试公司是一家企业服务公司。"
    }, {
      op: "set",
      path: "sections.CEO",
      after: "张三，曾任研发负责人。"
    }]
  }, { now: () => "2026-07-05T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.effects.length, 2);
  assert.deepEqual(result.effects.map((effect) => effect.storagePath), ["summary", "sections.CEO"]);
  assert.equal(result.effects[0].before, "旧摘要");
  assert.equal(result.effects[0].after, "测试公司是一家企业服务公司。");
  assert.equal(state.entries[0].summary, "测试公司是一家企业服务公司。");
  assert.equal(state.entries[0].sections.CEO, "张三，曾任研发负责人。");
  assert.equal(state.entries[0].updatedAt, "2026-07-05T00:00:00.000Z");
  assert.deepEqual(result.effects.map((effect) => ({
    path: effect.path,
    storagePath: effect.storagePath,
    before: effect.before,
    after: effect.after,
    changed: effect.changed
  })), [{
    path: "summary",
    storagePath: "summary",
    before: "旧摘要",
    after: "测试公司是一家企业服务公司。",
    changed: true
  }, {
    path: "sections.CEO",
    storagePath: "sections.CEO",
    before: "张三",
    after: "张三，曾任研发负责人。",
    changed: true
  }]);
});

test("lint patch applier syncs company basic info for scalar section fields", () => {
  const state = {
    entries: [{
      id: "entry1",
      type: "公司",
      title: "宇闻科技",
      sections: {},
      companyIntroData: { basicInfo: { 公司名称: "宇闻科技" } }
    }]
  };

  const result = applyLintPatchToState(state, {
    targetId: "entry1",
    operations: [{
      op: "set",
      path: "sections.总部/所在地",
      after: "珠海市"
    }, {
      op: "set",
      path: "sections.成立时间",
      after: "2026年6月"
    }, {
      op: "set",
      path: "sections.官网",
      after: "https://example.com"
    }]
  }, { now: () => "2026-07-05T00:00:00.000Z" });

  assert.equal(result.ok, true);
  assert.deepEqual(result.effects.map((effect) => effect.storagePath), [
    "companyIntroData.basicInfo.总部地址",
    "companyIntroData.basicInfo.成立时间",
    "companyIntroData.basicInfo.官网 / 产品链接"
  ]);
  assert.deepEqual(result.effects.map((effect) => effect.mirrors), [["companyIntro"], ["companyIntro"], ["companyIntro"]]);
  assert.equal(Object.hasOwn(state.entries[0].sections, "总部/所在地"), false);
  assert.equal(Object.hasOwn(state.entries[0].sections, "成立时间"), false);
  assert.equal(Object.hasOwn(state.entries[0].sections, "官网"), false);
  assert.equal(state.entries[0].companyIntroData.basicInfo.总部地址, "珠海市");
  assert.equal(state.entries[0].companyIntroData.basicInfo.成立时间, "2026年6月");
  assert.equal(state.entries[0].companyIntroData.basicInfo["官网 / 产品链接"], "https://example.com");
  assert.match(state.entries[0].companyIntro, /\d+\. 公司基本信息/);
  assert.match(state.entries[0].companyIntro, /总部地址：珠海市/);
  assert.equal(mapSectionToBasicInfoField("总部/所在地"), "总部地址");
  assert.deepEqual(result.effects.map((effect) => ({
    path: effect.path,
    storagePath: effect.storagePath,
    before: effect.before,
    after: effect.after,
    mirrors: effect.mirrors
  })), [{
    path: "sections.总部/所在地",
    storagePath: "companyIntroData.basicInfo.总部地址",
    before: "",
    after: "珠海市",
    mirrors: ["companyIntro"]
  }, {
    path: "sections.成立时间",
    storagePath: "companyIntroData.basicInfo.成立时间",
    before: "",
    after: "2026年6月",
    mirrors: ["companyIntro"]
  }, {
    path: "sections.官网",
    storagePath: "companyIntroData.basicInfo.官网 / 产品链接",
    before: "",
    after: "https://example.com",
    mirrors: ["companyIntro"]
  }]);
});

test("lint patch applier does not rebuild full company intro for scalar fields", () => {
  const state = {
    entries: [{
      id: "entry1",
      type: "公司",
      title: "地瓜机器人",
      sections: {
        行业地位: "旧版行业地位",
        竞争对手: "旧版竞争对手",
        近期动态: "旧版近期动态"
      },
      companyIntroData: {
        oneLine: { content: "地瓜机器人是机器人软硬件通用底座提供商。" },
        basicInfo: { 公司名称: "地瓜机器人", 公司阶段: "A轮", 所属行业: "具身智能 / 机器人" },
        financing: {
          rounds: [{ date: "2026年4月", round: "B2轮", amount: "1.5亿美元" }]
        }
      },
      companyIntro: [
        "1. 一句话简介",
        "地瓜机器人是机器人软硬件通用底座提供商。",
        "",
        "2. 公司基本信息",
        "公司名称：地瓜机器人",
        "所属行业：具身智能 / 机器人",
        "公司阶段：A轮",
        "",
        "3. 创始团队",
        "王丛担任CEO。",
        "",
        "4. 公司定位",
        "机器人软硬件通用底座提供商。",
        "",
        "5. 产品与服务",
        "提供芯片、算法和开发套件。",
        "",
        "6. 商业模式",
        "销售芯片和开发套件。",
        "",
        "7. 市场与行业",
        "面向机器人行业。",
        "",
        "8. 经营进展",
        "已完成多轮融资。"
      ].join("\n")
    }]
  };

  const result = applyLintPatchToState(state, {
    targetId: "entry1",
    operations: [{
      op: "set",
      path: "sections.成立时间",
      after: "2024年"
    }]
  });

  assert.equal(result.ok, true);
  assert.equal(state.entries[0].companyIntroData.basicInfo.成立时间, "2024年");
  assert.match(state.entries[0].companyIntro, /2\. 公司基本信息\n公司名称：地瓜机器人\n成立时间：2024年\n所属行业：具身智能 \/ 机器人\n公司阶段：A轮/);
  assert.doesNotMatch(state.entries[0].companyIntro, /融资与股东/);
  assert.equal(state.entries[0].sections.行业地位, "旧版行业地位");
});

test("lint patch applier rejects stale replace patches", () => {
  const state = {
    entries: [{ id: "entry1", summary: "当前摘要", sections: {} }]
  };

  const result = applyLintPatchToState(state, {
    targetId: "entry1",
    operations: [{ op: "replace", path: "summary", before: "旧摘要", after: "新摘要" }]
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /before mismatch/);
  assert.equal(state.entries[0].summary, "当前摘要");
});

test("lint patch applier appends idempotently and rejects unsupported paths", () => {
  const state = {
    entries: [{ id: "entry1", summary: "第一段", sections: {} }]
  };

  assert.equal(applyLintPatchToState(state, {
    targetId: "entry1",
    operations: [{ op: "append", path: "summary", after: "第二段" }]
  }).changed, true);
  assert.equal(applyLintPatchToState(state, {
    targetId: "entry1",
    operations: [{ op: "append", path: "summary", after: "第二段" }]
  }).changed, false);
  assert.equal(state.entries[0].summary, "第一段\n\n第二段");

  const bad = applyLintPatchToState(state, {
    targetId: "entry1",
    operations: [{ op: "set", path: "companyIntroData.financing.content", after: "不允许" }]
  });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Unsupported patch path/);
});

test("a failed later operation leaves the entire entry and its nested mirrors unchanged", () => {
  const entry = { id: "e", type: "公司", summary: "original", sections: { CEO: "current" }, companyIntroData: { basicInfo: { 公司名称: "公司" } } };
  const original = structuredClone(entry);
  const result = applyLintPatchToState({ entries: [entry] }, { targetId: "e", operations: [
    { op: "set", path: "sections.总部/所在地", after: "上海" },
    { op: "set", path: "summary", after: "new" },
    { op: "replace", path: "sections.CEO", before: "stale", after: "replacement" }
  ] });
  assert.equal(result.ok, false);
  assert.equal(result.changed, false);
  assert.equal(result.bytesWritten, 0);
  assert.equal(result.failedOperationIndex, 2);
  assert.deepEqual(result.effects, []);
  assert.deepEqual(entry, original);
});
