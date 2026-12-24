const testEnv = {};
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEmbeddingRagService, chunkText } = require("../rag/embedding-rag-service.js");
const { createEmbeddingProvider } = require("../rag/embedding-rag/embedding-provider.js");
const { templates, INTAKE_RULES } = require("../shared/shared-config.js");
const { cleanPublicPageText } = require("../text/text-cleaning.js");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
const { isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");

function createNormalizer() {
  return createWikiTextNormalizer({
    templates,
    intakeRules: INTAKE_RULES,
    companySummarySectionMaxLength: 300,
    cleanPublicPageText,
    isWebsiteBoilerplateLine,
    stripExternalCitationNumbers
  });
}

function createHashEmbeddingProvider(dimensions) {
  return createEmbeddingProvider({
    ragConfig: { embeddingDimensions: dimensions },
    readLocalEmbeddingConfig: () => ({ enabled: false }),
    readEmbeddingConfig: () => ({ enabled: false })
  });
}

test("chunkText preserves source priority groups", () => {
  const chunks = chunkText(`
--- 来源分组：上传资料正文（最高可信度）---
上传资料正文：测试公司 CEO 是张三。

--- 来源分组：互联网公开资料（最低可信度）---
互联网资料：测试公司 CEO 是李四。
`, { chunkSize: 80, chunkOverlap: 0 });

  assert.equal(chunks[0].priority, "upload");
  assert.equal(chunks.at(-1).priority, "public");
});

test("RAG retrieves relevant tail chunks from large uploaded material", async () => {
  const normalizer = createNormalizer();
  const service = createEmbeddingRagService({
    readRuntimeEnv: key => testEnv[key],
    templates,
    intakeRules: {
      ...INTAKE_RULES,
      maxModelInputLength: 8000,
      rag: { enabledOverLength: 1000, chunkSize: 500, chunkOverlap: 50, maxChunks: 8, embeddingDimensions: 128 }
    },
    normalizeWikiText: normalizer.normalizeWikiText,
    cleanPublicPageText,
    embeddingProvider: createHashEmbeddingProvider(128)
  });
  const filler = Array.from({ length: 80 }, (_, index) => `普通背景段落 ${index}：这是一段无关市场背景，不包含管理团队、融资或经营数据。`).join("\n\n");
  const material = {
    title: "测试公司大文件.md",
    companyName: "测试公司",
    text: `
--- 来源分组：上传资料正文（最高可信度）---
${filler}

测试公司创始人兼 CEO 是张三，CTO 是李四，核心团队来自云计算和数据库公司。
测试公司本轮融资计划融资 5000 万元，投后估值 5 亿元，资金用于产品研发和客户交付。
测试公司 2025 年收入 3200 万元，客户数超过 80 家。
`
  };

  const input = await service.buildModelInput(material);

  assert.equal(material.rag.enabled, true);
  assert.match(input, /RAG 召回/);
  assert.match(input, /创始人兼 CEO 是张三/);
  assert.match(input, /本轮融资计划融资 5000 万元/);
  assert.match(input, /2025 年收入 3200 万元/);
});

test("buildModelInput appends section-grouped vector evidence", async () => {
  const normalizer = createNormalizer();
  const searches = [];
  const service = createEmbeddingRagService({
    readRuntimeEnv: key => testEnv[key],
    templates,
    intakeRules: {
      ...INTAKE_RULES,
      maxModelInputLength: 12000,
      rag: { ...INTAKE_RULES.rag, sectionDatabaseMaxChunks: 2, sectionEvidenceMaxLength: 4000, embeddingDimensions: 32 }
    },
    normalizeWikiText: normalizer.normalizeWikiText,
    cleanPublicPageText,
    vectorStore: {
      isEnabled: () => true,
      search: async (query) => {
        searches.push(query);
        return [{
          id: `chunk-${searches.length}`,
          source_id: "src-upload",
          score: 0.91,
          content: searches.length % 2
            ? "测试公司 CEO 是张三，曾负责数据库产品。"
            : "测试公司核心业务是 AI 数据平台和企业智能体。"
        }];
      }
    }
  });

  const material = {
    title: "测试公司重新生成",
    type: "公司",
    companyName: "测试公司",
    sourceIds: ["src-upload"],
    text: "测试公司已有正文。"
  };

  const input = await service.buildModelInput(material);

  assert.equal(material.rag.enabled, true);
  assert.match(input, /按 Wiki 栏目分别从本地向量库召回的证据/);
  assert.match(input, /### 公司介绍\/公司基本信息/);
  assert.match(input, /### 公司介绍\/融资与股东/);
  assert.match(input, /### CEO/);
  assert.match(input, /### 核心业务/);
  assert.ok(searches.length > templates["公司"].length);
  assert.deepEqual(searches[0].sourceIds, ["src-upload"]);
});

test("local embedding failure disables local runner for current service process", async () => {
  const { createEmbeddingProvider } = require("../rag/embedding-rag/embedding-provider.js");
  const normalizer = createNormalizer(), auditEvents = [];
  let executions = 0;
  const embeddingProvider = createEmbeddingProvider({ ragConfig: { embeddingDimensions: 32 },
    readLocalEmbeddingConfig: () => ({ enabled: true, modelPath: "/model", runner: "/runner", python: "python" }),
    readEmbeddingConfig: () => ({ enabled: false }),
    readLocalModelRevision: async () => "fixture-model-v1",
    executeLocalEmbedding: async () => { executions++; throw new Error("runner unavailable"); },
    audit: { record: async (type, detail) => auditEvents.push({ type, detail }) }
  });
  const service = createEmbeddingRagService({ readRuntimeEnv: key => testEnv[key], templates,
    intakeRules: { ...INTAKE_RULES, rag: { embeddingDimensions: 32 } },
    normalizeWikiText: normalizer.normalizeWikiText, cleanPublicPageText, embeddingProvider });
  const first = await service.embedTexts(["第一次"]);
  const second = await service.embedTexts(["第二次"]);
  assert.equal(first[0].length, 32);
  assert.equal(second[0].length, 32);
  assert.equal(executions, 1);
  assert.equal(auditEvents.filter(event => event.type === "rag.embedding.fallback").length, 1);
});

test("OpenAI-compatible embedding uses full endpoint and payload extras", async () => {
  const normalizer = createNormalizer();
  const previous = {
    disabled: testEnv.LOCAL_EMBEDDING_DISABLED,
    endpoint: testEnv.EMBEDDING_ENDPOINT,
    apiKey: testEnv.EMBEDDING_API_KEY,
    model: testEnv.EMBEDDING_MODEL,
    provider: testEnv.EMBEDDING_PROVIDER,
    encoding: testEnv.EMBEDDING_ENCODING_FORMAT
  };
  const calls = [];
  testEnv.LOCAL_EMBEDDING_DISABLED = "1";
  testEnv.EMBEDDING_PROVIDER = "siliconflow";
  testEnv.EMBEDDING_ENDPOINT = "https://api.siliconflow.cn/v1/embeddings";
  testEnv.EMBEDDING_API_KEY = "test-key";
  testEnv.EMBEDDING_MODEL = "Qwen/Qwen3-Embedding-8B";
  testEnv.EMBEDDING_ENCODING_FORMAT = "float";
  try {
    const service = createEmbeddingRagService({
      readRuntimeEnv: key => testEnv[key],
      templates,
      intakeRules: {
        ...INTAKE_RULES,
        rag: { embeddingDimensions: 32 }
      },
      normalizeWikiText: normalizer.normalizeWikiText,
      cleanPublicPageText,
      fetchImpl: async (url, options) => {
        calls.push({ url, body: JSON.parse(options.body), authorization: options.headers.Authorization });
        return {
          ok: true,
          json: async () => ({
            data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }]
          })
        };
      }
    });

    const embeddings = await service.embedTexts(["测试"]);

    assert.deepEqual(embeddings, [[0.1, 0.2, 0.3]]);
    assert.equal(calls[0].url, "https://api.siliconflow.cn/v1/embeddings");
    assert.equal(calls[0].body.model, "Qwen/Qwen3-Embedding-8B");
    assert.equal(calls[0].body.encoding_format, "float");
    assert.equal(calls[0].authorization, "Bearer test-key");
  } finally {
    restoreEnv("LOCAL_EMBEDDING_DISABLED", previous.disabled);
    restoreEnv("EMBEDDING_ENDPOINT", previous.endpoint);
    restoreEnv("EMBEDDING_API_KEY", previous.apiKey);
    restoreEnv("EMBEDDING_MODEL", previous.model);
    restoreEnv("EMBEDDING_PROVIDER", previous.provider);
    restoreEnv("EMBEDDING_ENCODING_FORMAT", previous.encoding);
  }
});

test("external embedding failure switches the service identity to local hash and avoids repeated timeouts", async () => {
  const normalizer = createNormalizer();
  const previous = {
    disabled: testEnv.LOCAL_EMBEDDING_DISABLED,
    endpoint: testEnv.EMBEDDING_ENDPOINT,
    apiKey: testEnv.EMBEDDING_API_KEY,
    model: testEnv.EMBEDDING_MODEL,
    provider: testEnv.EMBEDDING_PROVIDER
  };
  const audits = [];
  let calls = 0;
  testEnv.LOCAL_EMBEDDING_DISABLED = "1";
  testEnv.EMBEDDING_PROVIDER = "siliconflow";
  testEnv.EMBEDDING_ENDPOINT = "https://api.siliconflow.cn/v1/embeddings";
  testEnv.EMBEDDING_API_KEY = "test-key";
  testEnv.EMBEDDING_MODEL = "Qwen/Qwen3-Embedding-8B";
  try {
    const service = createEmbeddingRagService({
      readRuntimeEnv: key => testEnv[key],
      templates,
      intakeRules: {
        ...INTAKE_RULES,
        rag: { embeddingDimensions: 32 }
      },
      normalizeWikiText: normalizer.normalizeWikiText,
      cleanPublicPageText,
      appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
      fetchImpl: async () => {
        calls += 1;
        throw new Error("embedding timeout");
      }
    });

    const first = await service.embedTexts(["第一次"]);
    const second = await service.embedTexts(["第二次"]);

    assert.equal(first[0].length, 32);
    assert.equal(second[0].length, 32);
    assert.equal(calls, 1);
    assert.equal(audits.filter((event) => event.type === "rag.embedding.fallback").length, 1);
    assert.deepEqual(await service.resolveEmbeddingIdentity(), {
      provider: "local-hash",
      model: "sha256-hash",
      dimensions: 32
    });
  } finally {
    restoreEnv("LOCAL_EMBEDDING_DISABLED", previous.disabled);
    restoreEnv("EMBEDDING_ENDPOINT", previous.endpoint);
    restoreEnv("EMBEDDING_API_KEY", previous.apiKey);
    restoreEnv("EMBEDDING_MODEL", previous.model);
    restoreEnv("EMBEDDING_PROVIDER", previous.provider);
  }
});

function restoreEnv(name, value) {
  if (value === undefined) delete testEnv[name];
  else testEnv[name] = value;
}
