const test = require("node:test");
const assert = require("node:assert/strict");

const pendingFactoryApi = require("../frontend/app-ingest-pending-factory.js");

function createMockFactory() {
  const calls = [];
  const factory = pendingFactoryApi.create({
    ingestViewModel: {
      createIngestPending: (input) => {
        calls.push(["createIngestPending", input]);
        return { id: "ingest", ...input };
      },
      createGenericPending: (input) => {
        calls.push(["createGenericPending", input]);
        return { id: input.prefix, ...input };
      }
    }
  });
  return { factory, calls };
}

test("app ingest pending factory delegates regular ingest pending creation", () => {
  const { factory, calls } = createMockFactory();

  const pending = factory.createIngestPending({
    companyName: "测试公司",
    uploader: "用户",
    channel: "上传",
    fileCount: 2,
    hasText: true,
    entryType: "公司",
    deepResearch: false
  });

  assert.equal(pending.id, "ingest");
  assert.deepEqual(calls[0], ["createIngestPending", {
    companyName: "测试公司",
    uploader: "用户",
    channel: "上传",
    fileCount: 2,
    hasText: true,
    entryType: "公司",
    deepResearch: false
  }]);
});

test("app ingest pending factory builds regenerate pending", () => {
  const { factory, calls } = createMockFactory();

  const pending = factory.createRegeneratePending({ title: "医疗报告", sourceIds: ["s1", "s2"] });

  assert.equal(pending.prefix, "job_regenerate");
  assert.equal(pending.title, "医疗报告 重新生成中");
  assert.equal(pending.fileCount, 2);
  assert.equal(calls[0][0], "createGenericPending");
  assert.deepEqual(pending.steps.map((step) => step.name), ["读取原条目来源", "后台解析补充文件", "DeepSeek 重新整理草稿", "写入更新队列"]);
});

test("app ingest pending factory builds lint research pending with fallback title", () => {
  const { factory } = createMockFactory();

  const pending = factory.createLintResearchPending(null);

  assert.equal(pending.prefix, "job_lint_research");
  assert.equal(pending.title, "条目 补检索中");
  assert.equal(pending.channel, "Wiki 清洗补检索");
  assert.equal(pending.hasText, true);
});
