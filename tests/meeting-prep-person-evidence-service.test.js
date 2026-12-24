"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildPersonEvidenceQueries,
  createMeetingPrepPersonEvidenceService,
  normalizePeople,
  normalizePersonResources
} = require("../meeting-prep/meeting-prep-person-evidence-service.js");

test("person evidence queries include aliases, institutions and exact identifiers", () => {
  const queries = buildPersonEvidenceQueries([{
    name: "余沛源",
    aliases: ["Peiyuan Yu", "Yu Peiyuan"],
    institutions: ["南方科技大学", "UCLA", "LBNL"],
    identifiers: ["CN116646027A", "Science 2026 paper"]
  }], "三项纪元");

  assert.ok(queries.some((item) => item.query.includes("\"Peiyuan Yu\"")));
  assert.ok(queries.some((item) => item.query.includes("\"UCLA\"")));
  assert.ok(queries.some((item) => item.query.includes("\"CN116646027A\"")));
  assert.ok(queries.some((item) => item.intent === "company_relationship"));
  assert.ok(queries.every((item) => item.searchSubject === "余沛源"));
});

test("person evidence query budget preserves high-value alias and institution searches", () => {
  const people = ["甲", "乙", "丙", "丁", "戊"].map((name) => ({ name }));
  people.push({
    name: "陈思衡",
    aliases: ["Siheng Chen"],
    institutions: ["上海交通大学"],
    identifiers: ["W_Q33RMAAAAJ"]
  });
  const queries = buildPersonEvidenceQueries(people, "无尽前沿", [{
    personName: "陈思衡",
    intent: "official_profile",
    query: "\"Siheng Chen\" \"Shanghai Jiao Tong University\""
  }]);

  assert.equal(queries.length, 12);
  assert.ok(queries.some((item) => item.query.includes("W_Q33RMAAAAJ")));
  assert.ok(queries.some((item) => item.query.includes("Shanghai Jiao Tong University")));
});

test("person evidence research finds authoritative Yu Peiyuan profile and patent in two rounds", async () => {
  const plans = [];
  const searches = [];
  const modelService = {
    planPersonResearch: async (input) => {
      plans.push(input);
      if (plans.length === 1) {
        return {
          people: [{
            name: "余沛源",
            aliases: ["Peiyuan Yu", "Yu Peiyuan"],
            institutions: ["南方科技大学"],
            patentNumbers: ["CN116646027A"]
          }],
          queries: [{
            personName: "余沛源",
            intent: "official_profile",
            query: "\"余沛源\" 南方科技大学 个人主页"
          }]
        };
      }
      assert.ok(input.discoveredPages.some((page) => page.url.includes("sustech.edu.cn")));
      return {
        people: [{
          name: "余沛源",
          aliases: ["Peiyuan Yu"],
          institutions: ["UCLA", "LBNL"],
          paperTitles: ["Science 2026"]
        }],
        queries: [{
          personName: "余沛源",
          intent: "institution",
          query: "\"Peiyuan Yu\" UCLA LBNL"
        }]
      };
    }
  };
  const service = createMeetingPrepPersonEvidenceService({
    now: () => "2026-07-28T00:00:00.000Z",
    modelService,
    searchProvider: {
      collect: async ({ queries }) => {
        searches.push(queries);
        if (searches.length === 1) {
          return {
            pages: [{
              url: "https://sustech.edu.cn/zh/faculties/yupeiyuan.html",
              title: "余沛源 - 南方科技大学",
              rawText: "余沛源，Peiyuan Yu，2017年获 UCLA 博士，曾在 LBNL 从事博士后研究。"
            }, {
              url: "https://patents.google.com/patent/CN116646027A/zh",
              title: "CN116646027A",
              rawText: "发明人余沛源，申请人为南方科技大学。"
            }]
          };
        }
        return {
          pages: [{
            url: "https://science.sustech.edu.cn/portal/list/index/id/10/type/kycg",
            title: "南科大科研成果",
            rawText: "余沛源团队在 Science 发表研究成果。"
          }]
        };
      }
    }
  });

  const result = await service.collect({
    request: {
      companyName: "三项纪元",
      attendeeNames: ["余沛源"],
      supplementalMaterials: [{
        filename: "三项纪元 BP.pdf",
        text: "余沛源，UCLA 博士，专利 CN116646027A。"
      }]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(searches.length, 2);
  assert.ok(searches[0].some((item) => item.query.includes("CN116646027A")));
  assert.ok(searches[1].some((item) => item.query.includes("UCLA")));
  assert.equal(result.value.people[0].status, "authority_evidence_found");
  assert.ok(result.value.people[0].authoritySourceIds.length >= 2);
  assert.equal(result.value.resources.find(
    (resource) => resource.url.includes("CN116646027A")
  ).authority.kind, "patent_registry");
});

test("person evidence service exposes disabled and empty-person outcomes without searching", async () => {
  const disabled = createMeetingPrepPersonEvidenceService();
  assert.equal(disabled.isEnabled(), false);
  assert.equal((await disabled.collect({ request: {} })).ok, false);

  let searched = false;
  const empty = createMeetingPrepPersonEvidenceService({
    searchProvider: {
      collect: async () => {
        searched = true;
        return { pages: [] };
      }
    }
  });
  const result = await empty.collect({ request: {} });
  assert.equal(result.ok, true);
  assert.equal(result.value.attempted, false);
  assert.equal(searched, false);
});

test("person evidence service degrades model planning and reports weak or absent evidence", async () => {
  const service = createMeetingPrepPersonEvidenceService({
    now: () => "2026-07-28T00:00:00.000Z",
    modelService: {
      planPersonResearch: async () => {
        throw new Error("model unavailable");
      }
    },
    searchProvider: {
      collect: async () => ({
        pages: [{
          url: "https://example.com/interview",
          title: "关于张三的访谈",
          searchSnippet: "张三谈创业经历。"
        }, {
          title: "missing URL",
          searchSnippet: "必须丢弃"
        }]
      })
    }
  });
  const result = await service.collect({
    request: {
      companyName: "示例公司",
      attendeeNames: ["张三", "李四"]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.value.planningDegraded, true);
  assert.equal(result.value.people.find((person) => person.name === "张三").status, "public_evidence_found");
  assert.equal(result.value.people.find((person) => person.name === "李四").status, "public_evidence_insufficient");
  assert.equal(result.value.rounds[1].queries.length, 0);
  assert.equal(result.value.resources.length, 1);
});

test("person evidence service returns a failed Result when search provider fails", async () => {
  const service = createMeetingPrepPersonEvidenceService({
    searchProvider: {
      collect: async () => ({ ok: false, error: "search unavailable" })
    }
  });
  const result = await service.collect({ request: { attendeeNames: ["张三"] } });
  assert.equal(result.ok, false);
  assert.match(String(result.error), /search unavailable/);
});

test("person evidence service preserves authoritative first-round pages when followup search fails", async () => {
  let searches = 0;
  const service = createMeetingPrepPersonEvidenceService({
    modelService: {
      planPersonResearch: async () => ({
        people: [{
          name: "张牧涵",
          aliases: ["Muhan Zhang"],
          institutions: ["北京大学"]
        }],
        queries: searches ? [{ query: "\"Muhan Zhang\" papers", personName: "张牧涵" }] : []
      })
    },
    searchProvider: {
      collect: async () => {
        searches += 1;
        if (searches === 1) {
          return {
            pages: [{
              url: "https://www.ai.pku.edu.cn/info/1009/1772.htm",
              title: "张牧涵（全职）",
              rawText: "张牧涵，北京大学人工智能研究院助理教授。"
            }]
          };
        }
        return { ok: false, error: "Chromium Search timed out after 12000ms" };
      }
    }
  });

  const result = await service.collect({
    request: { attendeeNames: ["张牧涵"] }
  });

  assert.equal(result.ok, true);
  assert.equal(result.value.attempted, true);
  assert.equal(result.value.people[0].status, "authority_evidence_found");
  assert.equal(result.value.resources.length, 1);
  assert.equal(result.value.rounds[1].status, "degraded");
  assert.match(result.value.warning, /timed out/);
});

test("person evidence normalizers merge duplicate people and discard invalid pages", () => {
  assert.deepEqual(normalizePeople([{
    personName: "张三",
    aliases: "Zhang San",
    institutions: ["A 大学"],
    dois: ["10.1/example"]
  }, {
    name: "张三",
    aliases: ["Z. San"],
    patentNumbers: ["CN1"]
  }], ["张三"]), [{
    name: "张三",
    aliases: ["Zhang San", "Z. San"],
    institutions: ["A 大学"],
    identifiers: ["10.1/example", "CN1"]
  }]);
  assert.deepEqual(normalizePersonResources([
    null,
    { url: "", title: "invalid" },
    {
      url: "https://orcid.org/0000-0001",
      sourceName: "ORCID",
      rawMarkdown: "profile"
    }
  ], "2026-07-28"), [{
    id: "meeting:person:3:https://orcid.org/0000-0001",
    url: "https://orcid.org/0000-0001",
    title: "",
    publisher: "ORCID",
    publishedAt: "",
    retrievedAt: "2026-07-28",
    sourceType: "person_evidence",
    excerpt: "profile",
    authority: { kind: "scholarly_registry", level: "strong", score: 3 }
  }]);
});

test("person evidence planning can discover people from seeded company pages", async () => {
  let planInput;
  const service = createMeetingPrepPersonEvidenceService({
    modelService: {
      planPersonResearch: async (input) => {
        planInput = planInput || input;
        return {
          people: [{ name: "余沛源" }],
          queries: []
        };
      }
    },
    searchProvider: {
      collect: async () => ({ pages: [] })
    }
  });
  const result = await service.collect({
    request: { companyName: "三项纪元" },
    discoveredPages: [{
      url: "https://example.com/company",
      title: "三项纪元团队",
      excerpt: "余沛源负责核心技术。"
    }]
  });

  assert.equal(result.ok, true);
  assert.match(planInput.discoveredPages[0].excerpt, /余沛源/);
  assert.equal(result.value.people[0].name, "余沛源");
});

test("person evidence planning carries ODR seed people into the next search round", async () => {
  let planningInput;
  const service = createMeetingPrepPersonEvidenceService({
    modelService: {
      planPersonResearch: async (input) => {
        planningInput = planningInput || input;
        return {
          people: [{
            name: "陈思衡",
            aliases: ["Siheng Chen"],
            institutions: ["上海交通大学"]
          }],
          queries: []
        };
      }
    },
    searchProvider: {
      collect: async () => ({ pages: [] })
    }
  });
  const result = await service.collect({
    request: { companyName: "无尽前沿" },
    seedPeople: [{ name: "陈思衡" }],
    discoveredPages: [{
      url: "https://soai.sjtu.edu.cn/cn/facultydetails/zzjs/sihengc"
    }]
  });

  assert.equal(result.ok, true);
  assert.equal(planningInput.seedPeople[0].name, "陈思衡");
  assert.equal(planningInput.discoveredPages[0].url.includes("sjtu.edu.cn"), true);
  assert.ok(result.value.rounds[0].queries.some((item) => item.query.includes("Siheng Chen")));
});
