"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildGeneratedTerminologyInstruction,
  buildTranslationTerminologyInstruction,
  normalizeGeneratedTerminology,
  protectTranslationTerminology,
  restoreTranslationTerminology
} = require("../text/translation-terminology-service.js");

test("translation terminology protection preserves canonical technical names", () => {
  const input = "The company builds ai agent products with Graph RAG, llmops, SaaS APIs, LLMs, GPU infrastructure and Docker.";
  const protectedInput = protectTranslationTerminology(input);

  assert.doesNotMatch(protectedInput.text, /ai agent/i);
  assert.doesNotMatch(protectedInput.text, /Graph RAG/i);
  assert.match(protectedInput.text, /⟦EW_TERM_0⟧/);
  assert.equal(
    restoreTranslationTerminology(protectedInput.text, protectedInput),
    "The company builds AI Agent products with Graph RAG, LLMOps, SaaS APIs, LLMs, GPU infrastructure and Docker."
  );
});

test("translation terminology protection leaves stable translatable concepts unprotected", () => {
  const input = "foundation model, large language model, multimodal, workflow, fine-tuning, embedding and context window";
  const protectedInput = protectTranslationTerminology(input);

  assert.equal(protectedInput.text, input);
  assert.deepEqual(protectedInput.mappings, []);
});

test("translation terminology restoration rejects missing duplicated and unknown placeholders", () => {
  const protectedInput = protectTranslationTerminology("AI Agent uses RAG.");

  assert.throws(
    () => restoreTranslationTerminology("没有保留术语", protectedInput),
    /changed protected terminology: AI Agent/
  );
  assert.throws(
    () => restoreTranslationTerminology(`${protectedInput.text} ${protectedInput.text}`, protectedInput),
    /changed protected terminology: AI Agent/
  );
  assert.throws(
    () => restoreTranslationTerminology("未知 ⟦EW_TERM_99⟧", { mappings: [] }),
    /unknown terminology placeholders/
  );
});

test("translation terminology prompt distinguishes protected names from translatable concepts", () => {
  const instruction = buildTranslationTerminologyInstruction();

  assert.match(instruction, /保持 AI Agent/);
  assert.match(instruction, /不得把 AI Agent 改成“AI 代理”“智能代理”/);
  assert.match(instruction, /foundation model/);
});

test("generated terminology normalizer repairs direct translations without rewriting accepted Chinese terms", () => {
  assert.equal(
    normalizeGeneratedTerminology("公司提供AI代理平台、智能代理系统和 AI 副驾驶产品。"),
    "公司提供AI Agent平台、AI Agent系统和 AI Copilot产品。"
  );
  assert.equal(
    normalizeGeneratedTerminology("公司研发智能体、基础模型、大语言模型和多模态工作流。"),
    "公司研发智能体、基础模型、大语言模型和多模态工作流。"
  );
  assert.equal(normalizeGeneratedTerminology("api and llmops"), "API and LLMOps");
  assert.match(buildGeneratedTerminologyInstruction(), /必须写 AI Agent/);
});
