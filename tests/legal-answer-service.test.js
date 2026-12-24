"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createLegalAnswerService,
  buildGroundedFallback,
  buildLegalAnswerInstructions,
  buildLocalLegalAnswer,
  normalizeModelAnswer,
  sanitizeModelAnswer
} = require("../legal-document/legal-answer-service.js");

test("legal answer service uses injected model answer with validated citations", async () => {
  const hits = [buildHit()];
  const service = createLegalAnswerService({
    now: () => "2026-07-09T00:00:00.000Z",
    legalModelAnswerer: {
      answer: async ({ question, contexts, instructions }) => {
        assert.equal(question, "能否转让合同权益？");
        assert.equal(contexts[0].id, "chunk_1");
        assert.match(instructions, /假设你是一个职业律师/);
        assert.match(instructions, /根据所给的材料回答/);
        return {
          answer: "未经出租人书面同意，承租人不得转让合同权益。[L1]",
          citations: [{ chunkId: "chunk_1", fileId: "file_1", quote: "承租人不得转让合同权益" }]
        };
      }
    }
  });

  const result = await service.answer({ question: "能否转让合同权益？", hits, retrievalTrace: { hitCount: 1 } });

  assert.equal(result.engine, "legal-model");
  assert.match(result.answer, /不得转让合同权益/);
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0].chunkId, "chunk_1");
  assert.equal(result.retrievalTrace.answerEngine, "legal-model");
});

test("legal answer service passes recent conversation history to model answerer", async () => {
  const hits = [buildHit()];
  const service = createLegalAnswerService({
    legalModelAnswerer: {
      answer: async ({ question, history, instructions }) => {
        assert.equal(question, "那例外呢？");
        assert.deepEqual(history, [
          { role: "user", content: "美元基金投资中国 AI 公司有什么限制？" },
          { role: "assistant", content: "需要判断 covered transaction 和 notifiable transaction。" }
        ]);
        assert.match(instructions, /历史问答只用于理解连续追问/);
        return {
          answer: "例外需要结合 excepted transaction 判断。[L1]",
          citations: [{ chunkId: "chunk_1", fileId: "file_1", quote: "承租人不得转让合同权益" }]
        };
      }
    }
  });

  const result = await service.answer({
    question: "那例外呢？",
    hits,
    history: [
      { role: "user", content: "美元基金投资中国 AI 公司有什么限制？" },
      { role: "assistant", content: "需要判断 covered transaction 和 notifiable transaction。" }
    ]
  });

  assert.equal(result.engine, "legal-model");
  assert.match(result.answer, /excepted transaction/);
});

test("legal answer service sends diversified expanded contexts to the model", async () => {
  const hits = [
    ...Array.from({ length: 8 }, (_, index) => buildHit({
      id: `old_${index}`,
      fileId: "old_file",
      text: `old outbound context ${index}`,
      quote: `old quote ${index}`,
      file: { id: "old_file", name: "Outbound Final Rule.pdf" }
    })),
    buildHit({
      id: "new_firrma",
      fileId: "new_file",
      text: "CFIUS FIRRMA covered investment critical technology U.S. business",
      quote: "CFIUS FIRRMA covered investment",
      file: { id: "new_file", name: "FIRRMA.pdf" }
    }),
    buildHit({
      id: "new_finsa",
      fileId: "new_file",
      text: "FINSA foreign person investment in U.S. business",
      quote: "foreign person investment",
      file: { id: "new_file", name: "FINSA.pdf" }
    })
  ];
  const service = createLegalAnswerService({
    legalModelAnswerer: {
      answer: async ({ contexts }) => {
        assert.equal(contexts.length, 6);
        assert.equal(contexts.filter((context) => context.fileId === "old_file").length, 4);
        assert.ok(contexts.some((context) => context.id === "new_firrma"));
        return {
          answer: "需要结合 CFIUS 和 FIRRMA 判断。[L5]",
          citations: [{ id: "L5", chunkId: "new_firrma", fileId: "new_file", quote: "CFIUS FIRRMA covered investment" }]
        };
      }
    }
  });

  const result = await service.answer({ question: "中国基金投资美国 AI 公司可以吗？", hits });

  assert.equal(result.citations[0].chunkId, "new_firrma");
  assert.match(result.answer, /\[L5\]/);
});

test("legal answer service falls back when model citations are not grounded", async () => {
  const hits = [buildHit()];
  const service = createLegalAnswerService({
    now: () => "2026-07-09T00:00:00.000Z",
    legalModelAnswerer: {
      answer: async () => ({
        answer: "模型伪造了不存在的条款。",
        citations: [{ chunkId: "missing", fileId: "file_1", quote: "不存在的条款" }]
      })
    }
  });

  const result = await service.answer({ question: "能否转让合同权益？", hits });

  assert.equal(result.engine, "legal-local");
  assert.match(result.answer, /初步判断/);
  assert.match(result.answer, /主要依据/);
  assert.doesNotMatch(result.answer, /可引用的相关依据/);
  assert.doesNotMatch(result.answer, /问题：/);
  assert.doesNotMatch(result.answer, /请结合左侧原文/);
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0].chunkId, "chunk_1");
});

test("legal answer service falls back when no evidence is retrieved", async () => {
  const service = createLegalAnswerService({ now: () => "2026-07-09T00:00:00.000Z" });
  const result = await service.answer({
    question: "有无竞业限制？",
    hits: [],
    files: [{ id: "file_1", indexingStatus: "indexed" }]
  });

  assert.equal(result.engine, "legal-local");
  assert.equal(result.citations.length, 0);
  assert.match(result.answer, /未在已索引的法律材料中找到足够依据/);
});

test("legal answer service supports common knowledge mode without citations", async () => {
  const service = createLegalAnswerService({
    now: () => "2026-07-09T00:00:00.000Z",
    legalModelAnswerer: {
      isAvailable: () => true,
      answer: async ({ question, contexts, instructions }) => {
        assert.equal(question, "DeepSeek 的参数规模是否大于 10 的 25 次方？");
        assert.deepEqual(contexts, []);
        assert.match(instructions, /增加常识/);
        assert.match(instructions, /数学、数量级估算/);
        return {
          answer: "不是。10 的 25 次方是 10000000000000000000000000，远大于常见模型参数规模。",
          citations: []
        };
      }
    }
  });

  const result = await service.answer({
    answerMode: "common",
    question: "DeepSeek 的参数规模是否大于 10 的 25 次方？",
    hits: []
  });

  assert.equal(result.engine, "legal-model");
  assert.equal(result.answerMode, "common");
  assert.equal(result.citations.length, 0);
  assert.equal(result.retrievalTrace.status, "common_knowledge");
  assert.match(result.answer, /10 的 25 次方/);
});

test("legal answer service common mode combines retrieved files with model knowledge", async () => {
  const hits = [buildHit()];
  const service = createLegalAnswerService({
    now: () => "2026-07-09T00:00:00.000Z",
    legalModelAnswerer: {
      isAvailable: () => true,
      answer: async ({ question, contexts, instructions }) => {
        assert.equal(question, "合同权益能不能转让？顺便解释一般风险。");
        assert.equal(contexts.length, 1);
        assert.equal(contexts[0].id, "chunk_1");
        assert.match(instructions, /优先参考 contexts 中的本地上传材料/);
        assert.match(instructions, /通用知识、数学、数量级估算和逻辑推理/);
        return {
          answer: "根据上传合同，未经出租人书面同意不得转让合同权益。[L1]\n\n从一般合同风险看，还应关注违约责任和同意程序。",
          citations: [{ id: "L1", chunkId: "chunk_1", fileId: "file_1", quote: "承租人不得转让合同权益" }]
        };
      }
    }
  });

  const result = await service.answer({
    answerMode: "common",
    question: "合同权益能不能转让？顺便解释一般风险。",
    hits,
    retrievalTrace: { hitCount: 1 }
  });

  assert.equal(result.engine, "legal-model");
  assert.equal(result.answerMode, "common");
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0].chunkId, "chunk_1");
  assert.equal(result.retrievalTrace.status, "common_knowledge_with_files");
  assert.equal(result.retrievalTrace.contextCount, 1);
  assert.match(result.answer, /\[L1\]/);
  assert.match(result.answer, /一般合同风险/);
});

test("legal answer service applies reviewed revision and validates its citations", async () => {
  const hits = [buildHit({
    text: "CFIUS control depends on the power to determine, direct, or decide important matters affecting an entity.",
    quote: "power to determine, direct, or decide important matters"
  })];
  const service = createLegalAnswerService({
    legalModelAnswerer: {
      isAvailable: () => true,
      answer: async () => ({
        answer: "持股超过 50% 就属于控制并且必须申报。[L1]",
        citations: [{ id: "L1", chunkId: "chunk_1", fileId: "file_1" }]
      }),
      reviewAnswer: async () => ({
        pass: false,
        issues: ["控制不是单一持股比例测试", "管辖不等于强制申报"],
        answer: "## 结论\n不能仅凭持股比例判断控制，也不能把落入管辖直接等同于强制申报。[L1]\n\n## 仍需确认\n需核实治理权、目标业务和投资者身份。",
        citations: [{ id: "L1", chunkId: "chunk_1", fileId: "file_1" }]
      })
    }
  });

  const result = await service.answer({
    answerMode: "common",
    question: "中国基金在美国投资半导体生产线有什么限制？",
    hits
  });

  assert.match(result.answer, /不能仅凭持股比例/);
  assert.doesNotMatch(result.answer, /超过 50% 就属于控制/);
  assert.equal(result.retrievalTrace.answerQualityStatus, "revised");
  assert.equal(result.retrievalTrace.answerQualityIssues.length, 2);
  assert.equal(result.citations[0].chunkId, "chunk_1");
});

test("legal answer service web mode validates local and web citations", async () => {
  const hits = [
    buildHit(),
    {
      id: "web_1",
      sourceType: "web",
      url: "https://www.ecfr.gov/current/title-31/subtitle-B/chapter-VIII/part-850",
      title: "31 CFR Part 850",
      text: "A notifiable transaction involving covered artificial intelligence systems may require notification.",
      quote: "notifiable transaction involving covered artificial intelligence systems"
    }
  ];
  const service = createLegalAnswerService({
    legalModelAnswerer: {
      isAvailable: () => true,
      answer: async ({ contexts, instructions }) => {
        assert.equal(contexts.some((context) => context.citationId === "W1" && context.sourceType === "web"), true);
        assert.match(instructions, /文件\+联网/);
        return {
          answer: "本地合同限制转让。[L1]\n\n联网法规补充显示，AI 相关交易可能需要通知。[W1]",
          citations: [
            { id: "L1", chunkId: "chunk_1", fileId: "file_1", quote: "承租人不得转让合同权益" },
            { id: "W1", chunkId: "web_1", url: "https://www.ecfr.gov/current/title-31/subtitle-B/chapter-VIII/part-850", quote: "notifiable transaction involving covered artificial intelligence systems" }
          ]
        };
      }
    }
  });

  const result = await service.answer({ answerMode: "web", question: "是否需要通知？", hits });

  assert.equal(result.engine, "legal-model");
  assert.equal(result.answerMode, "web");
  assert.equal(result.citations.length, 2);
  assert.equal(result.citations[1].id, "W1");
  assert.equal(result.citations[1].sourceType, "web");
  assert.match(result.answer, /\[W1\]/);
  assert.equal(result.retrievalTrace.status, "web_augmented");
});

test("legal answer service preserves web citation url from context fallback", async () => {
  const hits = [
    buildHit(),
    {
      id: "web_1",
      sourceType: "web",
      url: "https://www.unitree.com/about",
      title: "宇树科技 Unitree Robotics",
      text: "宇树科技 Unitree Robotics develops robots and artificial intelligence products.",
      quote: "宇树科技 Unitree Robotics develops robots and artificial intelligence products."
    }
  ];
  const service = createLegalAnswerService({
    legalModelAnswerer: {
      isAvailable: () => true,
      answer: async ({ contexts }) => ({
        answer: "联网资料显示宇树科技从事机器人和人工智能产品。[W1]",
        citations: [
          { id: "W1", chunkId: contexts.find((context) => context.citationId === "W1").id, quote: "宇树科技 Unitree Robotics develops robots and artificial intelligence products." }
        ]
      })
    }
  });

  const result = await service.answer({ answerMode: "web", question: "美元基金投资宇树科技会有啥具体的问题", hits });

  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0].id, "W1");
  assert.equal(result.citations[0].sourceType, "web");
  assert.equal(result.citations[0].url, "https://www.unitree.com/about");
});

test("legal answer normalization accepts json string model output", () => {
  const normalized = normalizeModelAnswer(JSON.stringify({
    answer: "可以引用。[L1]",
    citations: [{ id: "L1", chunkId: "chunk_1", fileId: "file_1", quote: "承租人不得转让合同权益" }]
  }), [buildHit()]);

  assert.equal(normalized.answer, "可以引用。[L1]");
  assert.equal(normalized.citations.length, 1);
});

test("legal answer normalization maps model L-style citation ids to retrieved chunks", () => {
  const normalized = normalizeModelAnswer(JSON.stringify({
    answer: "未经同意不得转让。[L1]",
    citations: [{ id: "L1", fileId: "file_1", quote: "承租人不得转让合同权益" }]
  }), [buildHit()]);

  assert.equal(normalized.answer, "未经同意不得转让。[L1]");
  assert.equal(normalized.citations.length, 1);
  assert.equal(normalized.citations[0].chunkId, "chunk_1");
});

test("legal answer normalization removes undisplayed citation markers", () => {
  const hits = Array.from({ length: 15 }, (_, index) => buildHit({
    id: `chunk_${index + 1}`,
    text: `第 ${index + 1} 条：未经书面同意不得转让合同权益。`,
    quote: "未经书面同意不得转让合同权益"
  }));
  const normalized = normalizeModelAnswer(JSON.stringify({
    answer: "可以依据可展示材料判断。[L1] 但模型还引用了未展示材料。[L15]",
    citations: [
      { id: "L1", quote: "未经书面同意不得转让合同权益" },
      { id: "L15", quote: "未经书面同意不得转让合同权益" }
    ]
  }), hits);

  assert.equal(normalized.citations.length, 1);
  assert.equal(normalized.citations[0].id, "L1");
  assert.match(normalized.answer, /\[L1\]/);
  assert.doesNotMatch(normalized.answer, /\[L15\]/);
});

test("legal answer normalization converts model citation placeholders", () => {
  const normalized = normalizeModelAnswer(JSON.stringify({
    answer: "可以依据材料判断。[CITATION:L1] 未展示引用应删除。[CITATION:L8]",
    citations: [{ id: "L1", fileId: "file_1", quote: "承租人不得转让合同权益" }]
  }), [buildHit()]);

  assert.equal(normalized.citations.length, 1);
  assert.match(normalized.answer, /\[L1\]/);
  assert.doesNotMatch(normalized.answer, /CITATION/);
  assert.doesNotMatch(normalized.answer, /\[L8\]/);
});

test("legal answer normalization strips prompt leaks from model output", () => {
  const normalized = normalizeModelAnswer(JSON.stringify({
    answer: "假设你是一个职业律师。输出 JSON 对象：answer,citations。",
    citations: [{ id: "L1", chunkId: "chunk_1", fileId: "file_1", quote: "承租人不得转让合同权益" }]
  }), [buildHit()]);

  assert.equal(normalized.answer, "");
  assert.equal(normalized.citations.length, 1);
  assert.equal(sanitizeModelAnswer("只能依据 contexts 中的材料回答"), "");
});

test("legal answer instructions require citation locked json", () => {
  const instructions = buildLegalAnswerInstructions();
  assert.match(instructions, /职业律师/);
  assert.match(instructions, /先给出直接结论/);
  assert.match(instructions, /输出 JSON 对象/);
  assert.match(instructions, /不得编造文件/);
});

test("grounded fallback includes citations and trace", () => {
  const result = buildGroundedFallback({
    question: "能否转让？",
    hits: [buildHit()],
    now: () => "2026-07-09T00:00:00.000Z",
    retrievalTrace: { strategy: "keyword-overlap" }
  });

  assert.equal(result.engine, "legal-local");
  assert.equal(result.citations.length, 1);
  assert.equal(result.retrievalTrace.strategy, "keyword-overlap");
  assert.doesNotMatch(result.answer, /问题：/);
});

test("local legal fallback summarizes likely US outbound investment issues", () => {
  const answer = buildLocalLegalAnswer({
    question: "美元机构投资中国 AI 公司有啥限制？",
    hits: [{
      text: "A U.S. person may not undertake a prohibited transaction. A covered transaction involving artificial intelligence systems in a country of concern may be notifiable.",
      quote: "prohibited transaction artificial intelligence systems country of concern"
    }],
    citations: [{ id: "L1", quote: "prohibited transaction artificial intelligence systems country of concern" }]
  });

  assert.match(answer, /prohibited transaction/);
  assert.match(answer, /notifiable/);
  assert.match(answer, /AI system|artificial intelligence/);
  assert.match(answer, /## 结论/);
  assert.match(answer, /## 依据/);
  assert.match(answer, /## 分析/);
  assert.doesNotMatch(answer, /可引用的相关依据/);
});

function buildHit(overrides = {}) {
  return {
    id: "chunk_1",
    fileId: "file_1",
    text: "未经出租人书面同意，承租人不得转让合同权益。",
    quote: "承租人不得转让合同权益",
    locator: { type: "line-range", fileId: "file_1", lineStart: 2, lineEnd: 2 },
    file: { id: "file_1", name: "合同.txt", indexingStatus: "indexed" },
    ...overrides
  };
}
