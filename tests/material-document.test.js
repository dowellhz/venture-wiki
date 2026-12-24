const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createMaterialDocument,
  createMaterialDocumentsFromIngest,
  isUsefulCleanedDocument,
  normalizeKind,
  trustScoreForKind
} = require("../ingest/material/material-document.js");

test("material documents sort by trust priority: uploaded before cleaned before public", () => {
  const docs = createMaterialDocumentsFromIngest({
    source: { id: "src1", title: "资料", type: "员工上传资料", path: "browser-local://file.md" },
    material: {
      text: "上传正文包含公司业务、团队、融资和产品资料。".repeat(20),
      publicPages: [{ title: "网页", url: "https://example.com", rawText: "网页正文" }]
    },
    companyName: "测试公司",
    cleanedText: "清洗正文包含公司业务、团队、融资和产品资料，并已经去除网页导航噪音。".repeat(8),
    archivePath: "/tmp/archive",
    normalizeWikiText: (text) => String(text || "").trim()
  });

  assert.deepEqual(docs.map((doc) => doc.name), ["uploaded.md", "cleaned.md", "public-pages/page-01.md"]);
  assert.equal(trustScoreForKind("upload") > trustScoreForKind("public"), true);
});

test("material documents clean web boilerplate before vector indexing", () => {
  const docs = createMaterialDocumentsFromIngest({
    source: { id: "src1", title: "资料", type: "网页上传", path: "company-only://测试公司" },
    material: {
      text: "首页 新闻 产品\n测试公司是一家数据平台公司。",
      publicPages: [{
        title: "门户页",
        url: "https://example.com",
        rawMarkdown: "首页 新闻 产品\n测试公司发布核心产品。"
      }]
    },
    companyName: "测试公司",
    cleanedText: "登录 注册\n测试公司服务企业客户。",
    archivePath: "/tmp/archive",
    normalizeWikiText: (text) => String(text || "").trim(),
    cleanPublicPageText: (text) => String(text || "").replace(/首页 新闻 产品|登录 注册/g, "").trim()
  });

  assert.doesNotMatch(docs.map((doc) => doc.markdown).join("\n"), /首页 新闻 产品|登录 注册/);
  assert.match(docs.map((doc) => doc.markdown).join("\n"), /测试公司发布核心产品/);
});

test("material documents skip title-only cleaned text", () => {
  const docs = createMaterialDocumentsFromIngest({
    source: { id: "src1", title: "星辰天合 空白入库", type: "网页上传", path: "company-only://星辰天合" },
    material: {
      text: "星辰天合是一家面向AI时代的统一数据平台提供商，专注分布式存储，为企业AI创新提供数据基础设施。".repeat(20),
      publicPages: []
    },
    companyName: "星辰天合",
    cleanedText: "星辰天合 空白入库",
    archivePath: "/tmp/archive",
    normalizeWikiText: (text) => String(text || "").trim()
  });

  assert.deepEqual(docs.map((doc) => doc.name), ["uploaded.md"]);
});

test("material document normalizes kinds, defaults and alternate content fields", () => {
  for (const [value, expected] of [
    ["uploaded file", "upload"], ["员工上传", "upload"], ["existing", "existing"], ["当前内容", "existing"],
    ["public-web", "public"], ["互联网搜索", "public"], ["generated-ai", "generated"], ["清洗生成", "generated"], ["other", "unknown"], [null, "unknown"]
  ]) assert.equal(normalizeKind(value), expected, String(value));

  const doc = createMaterialDocument({
    sourceKind: "existing",
    text: " body\r\ntext ",
    index: 2,
    sourceId: "s1",
    companyName: " Acme ",
    url: "https://example.test",
    metadata: { custom: true }
  });
  assert.equal(doc.kind, "existing");
  assert.equal(doc.name, "existing-2.md");
  assert.equal(doc.markdown, "body\ntext");
  assert.equal(doc.uri, "https://example.test");
  assert.deepEqual(doc.metadata, { custom: true, name: "existing-2.md", kind: "existing" });

  const raw = createMaterialDocument({ name: "web page", rawText: "raw", trustPriority: "custom", id: "id", title: "", sourceType: "web", uri: "u", archivePath: "a", markdownPath: "m" });
  assert.equal(raw.kind, "public");
  assert.equal(raw.title, "web page");
  assert.equal(raw.trustPriority, "custom");
  assert.equal(raw.id, "id");
});

test("cleaned document usefulness rejects placeholders and lossy summaries", () => {
  assert.equal(isUsefulCleanedDocument("short"), false);
  assert.equal(isUsefulCleanedDocument("Acme".repeat(30), { title: "Acme".repeat(30) }), false);
  assert.equal(isUsefulCleanedDocument("Acme 空白入库".padEnd(90, " "), { companyName: "Acme" }), false);
  assert.equal(isUsefulCleanedDocument("tiny summary".repeat(7), { uploaded: "long uploaded body".repeat(100) }), false);
  assert.equal(isUsefulCleanedDocument("Acme provides enterprise software, analytics and infrastructure products. ".repeat(5), { uploaded: "short" }), true);
});

test("material documents cover empty inputs and public page content fallbacks", () => {
  const docs = createMaterialDocumentsFromIngest({
    source: { id: "s1", title: "Acme", type: "web", path: "source:path", originalPath: "source:original" },
    material: {
      path: "material:path",
      publicPages: [
        { searchSummary: "summary", query: "q", intent: "i" },
        { title: "Snippet", searchSnippet: "snippet" },
        { title: "Empty" }
      ]
    },
    companyName: "Acme",
    cleanedText: "",
    archivePath: ""
  });
  assert.equal(docs.length, 3);
  assert.equal(docs.every((doc) => doc.kind === "public"), true);
  assert.equal(docs[0].markdownPath, "");
  assert.equal(docs[0].metadata.query, "q");
  assert.match(docs[0].markdown, /未命名网页/);
  assert.equal(trustScoreForKind("missing"), 0);
});
