"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  detectProductLanes,
  findSharedProductLanes,
  hasPreciseSharedCategory
} = require("../company-similarity/company-product-lane-service.js");

test("product lane detection separates GPU, optoelectronic and analog chips", () => {
  assert.deepEqual(detectProductLanes("自研 GPGPU 图形处理器").map((lane) => lane.id), ["gpu"]);
  assert.deepEqual(
    detectProductLanes("VCSEL、DFB 激光器和 EML 光通信芯片").map((lane) => lane.id),
    ["optoelectronic_chip"]
  );
  assert.deepEqual(
    detectProductLanes("模拟芯片、ADC 与电源管理芯片").map((lane) => lane.id),
    ["analog_chip"]
  );
});

test("product lane detection separates AI accelerator, model, serving and conversational products", () => {
  assert.deepEqual(detectProductLanes("大算力 AI 芯片的研发及加速卡").map((lane) => lane.id), [
    "ai_accelerator"
  ]);
  assert.deepEqual(detectProductLanes("端侧大模型与多模态大模型").map((lane) => lane.id), [
    "foundation_model"
  ]);
  assert.deepEqual(detectProductLanes("一站式大模型云服务与 MaaS 平台").map((lane) => lane.id), [
    "model_serving"
  ]);
  assert.deepEqual(detectProductLanes("对话式人工智能、语音识别和语音合成").map((lane) => lane.id), [
    "conversational_ai"
  ]);
});

test("product lane detection does not treat broad chip prose as an exact lane", () => {
  assert.deepEqual(detectProductLanes("高性能国产半导体芯片设计与系统集成"), []);
  assert.deepEqual(detectProductLanes("用于 GPU 对 GPU 互连，主要客户为 GPU 企业"), []);
  assert.equal(hasPreciseSharedCategory(["半导体与硬件 / 芯片设计"]), false);
  assert.equal(hasPreciseSharedCategory(["半导体与硬件 / AI 芯片"]), false);
  assert.equal(hasPreciseSharedCategory(["AI 与智能化 / 大模型"]), false);
  assert.equal(hasPreciseSharedCategory(["AI 与智能化 / AI 应用"]), false);
  assert.equal(hasPreciseSharedCategory(["AI 与智能化 / AIGC"]), true);
});

test("shared product lanes require the same exact lane id", () => {
  const gpu = detectProductLanes("GPU 图形处理器");
  const optoelectronic = detectProductLanes("VCSEL 光电芯片");

  assert.deepEqual(findSharedProductLanes(gpu, optoelectronic), []);
  assert.deepEqual(findSharedProductLanes(gpu, detectProductLanes("GPGPU 加速芯片")), gpu);
});

test("product lane detection keeps weak broad storage signals out of exact-lane evidence", () => {
  assert.deepEqual(detectProductLanes("对象存储备份"), [{
    id: "enterprise_storage",
    label: "企业级存储",
    strong: false
  }]);
  assert.deepEqual(
    detectProductLanes("软件定义存储、分布式存储与对象存储")[0],
    { id: "enterprise_storage", label: "企业级存储", strong: true }
  );
});
