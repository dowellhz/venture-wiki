const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiRepository } = require("../repositories/wiki-repository.js");

test("repository adds and finds drafts, sources, entries and pipeline items", () => {
  const state = { entries: [], drafts: [], sources: [], pipeline: [] };
  const repo = createWikiRepository(state);

  repo.addSource({ id: "src1", title: "资料1", usedBy: [] });
  repo.addDraft({ id: "draft1", sourceIds: ["src1"] });
  repo.addEntry({ id: "entry1", title: "公司A", type: "公司", sourceIds: ["src1"] });
  repo.addPipelineItem({ id: "pipe1", title: "资料1", status: "待审核", stepsDone: 5 });

  assert.equal(repo.findSourceById("src1").title, "资料1");
  assert.equal(repo.findDraftById("draft1").id, "draft1");
  assert.equal(repo.findEntryByTitleAndType("公司A", "公司").id, "entry1");
  assert.equal(repo.firstDraft().id, "draft1");
  assert.equal(repo.draftCount(), 1);
});

test("repository marks sources and pipeline by source ids", () => {
  const state = {
    entries: [],
    drafts: [{ id: "draft1", sourceIds: ["src1"] }],
    sources: [{ id: "src1", title: "资料1", usedBy: [] }],
    pipeline: [{ id: "pipe1", title: "资料1", status: "待审核", stepsDone: 5 }]
  };
  const repo = createWikiRepository(state);

  repo.markSourcesUsedBy(["src1"], "entry1", "人工审核通过");
  repo.updatePipelineForSourceTitles(["src1"], { status: "已发布", stepsDone: 6 });
  repo.removeDraftById("draft1");

  assert.deepEqual(state.sources[0].usedBy, ["entry1"]);
  assert.equal(state.sources[0].verified, "人工审核通过");
  assert.equal(state.pipeline[0].status, "已发布");
  assert.equal(state.pipeline[0].stepsDone, 6);
  assert.equal(state.drafts.length, 0);
});

test("repository normalizes entry source ids", () => {
  const state = {
    entries: [],
    drafts: [],
    sources: [{ id: "src1" }, { id: "src2" }, { id: "src3" }],
    pipeline: []
  };
  const repo = createWikiRepository(state);
  const entry = { id: "entry1", sourceIds: ["src1", "src2", "src1"] };

  assert.deepEqual(repo.getEntrySourceIds(entry), ["src1", "src2"]);
  repo.removeEntrySourceId(entry, "src2");

  assert.deepEqual(entry.sourceIds, ["src1"]);
});


test("repository finds company by strict title or alias overlap", () => {
  const state = {
    entries: [
      { id: "entry1", title: "硅动科技", type: "公司", status: "已发布", companyAliases: ["硅基流动"] },
      { id: "entry2", title: "硅谷动力", type: "公司", status: "已发布", companyAliases: [] }
    ],
    drafts: [],
    sources: [],
    pipeline: []
  };
  const repo = createWikiRepository(state);

  assert.equal(repo.findCompanyEntryByNameOrAlias({ title: "硅基流动" }).id, "entry1");
  assert.equal(repo.findCompanyEntryByNameOrAlias({ title: "硅谷" }), null);
});

test("repository does not merge a domain-shaped brand into an ASCII prefix company", () => {
  const state = {
    entries: [
      { id: "entry_superplane", title: "SuperPlane", type: "公司", status: "已发布", companyAliases: [] }
    ],
    drafts: [],
    sources: [],
    pipeline: []
  };
  const repo = createWikiRepository(state);

  assert.equal(repo.findCompanyEntryByNameOrAlias({ title: "Super.com" }), null);
});
