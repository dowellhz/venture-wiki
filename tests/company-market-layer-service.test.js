"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  areMarketLayersCompatible,
  detectMarketLayers,
  findSharedMarketLayers
} = require("../company-similarity/company-market-layer-service.js");

test("market layers distinguish chips, models, serving infrastructure and applications", () => {
  assert.deepEqual(detectMarketLayers([{ id: "ai_accelerator" }]), [
    { id: "compute_hardware", label: "算力芯片与硬件" }
  ]);
  assert.deepEqual(detectMarketLayers([{ id: "foundation_model" }]), [
    { id: "model_provider", label: "基础模型" }
  ]);
  assert.deepEqual(detectMarketLayers([{ id: "model_serving" }]), [
    { id: "ai_infrastructure", label: "模型服务基础设施" }
  ]);
  assert.deepEqual(detectMarketLayers([{ id: "conversational_ai" }]), [
    { id: "ai_application", label: "AI 应用" }
  ]);
});

test("market layer compatibility blocks known cross-layer matches and tolerates unknown data", () => {
  const hardware = detectMarketLayers([{ id: "ai_accelerator" }]);
  const model = detectMarketLayers([{ id: "foundation_model" }]);

  assert.equal(areMarketLayersCompatible(hardware, model), false);
  assert.equal(areMarketLayersCompatible(hardware, []), true);
  assert.deepEqual(findSharedMarketLayers(hardware, model), []);
  assert.deepEqual(findSharedMarketLayers(hardware, hardware), hardware);
});
