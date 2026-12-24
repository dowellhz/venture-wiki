"use strict";

const AI_LAYER_LABELS = Object.freeze({
  model: "AI / 模型层",
  infrastructure: "AI / 基础设施层",
  agent: "AI / Agent",
  application: "AI / 应用层",
  embodied: "AI / 具身智能"
});

function resolveAiFinancingLayerLabel(event = {}) {
  return AI_LAYER_LABELS[event.topicClassification?.layer] || "AI / 其他";
}

module.exports = {
  AI_LAYER_LABELS,
  resolveAiFinancingLayerLabel
};
