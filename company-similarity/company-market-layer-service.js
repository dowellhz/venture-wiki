"use strict";

const LANE_MARKET_LAYERS = Object.freeze({
  gpu: { id: "compute_hardware", label: "算力芯片与硬件" },
  cpu: { id: "compute_hardware", label: "算力芯片与硬件" },
  ai_accelerator: { id: "compute_hardware", label: "算力芯片与硬件" },
  fpga: { id: "compute_hardware", label: "算力芯片与硬件" },
  optoelectronic_chip: { id: "specialized_chip", label: "专用芯片与器件" },
  analog_chip: { id: "specialized_chip", label: "专用芯片与器件" },
  mcu: { id: "specialized_chip", label: "专用芯片与器件" },
  memory_chip: { id: "specialized_chip", label: "专用芯片与器件" },
  rf_chip: { id: "specialized_chip", label: "专用芯片与器件" },
  power_semiconductor: { id: "specialized_chip", label: "专用芯片与器件" },
  sensor_chip: { id: "specialized_chip", label: "专用芯片与器件" },
  foundation_model: { id: "model_provider", label: "基础模型" },
  model_serving: { id: "ai_infrastructure", label: "模型服务基础设施" },
  conversational_ai: { id: "ai_application", label: "AI 应用" },
  video_generation: { id: "ai_application", label: "AI 应用" },
  enterprise_storage: { id: "enterprise_infrastructure", label: "企业基础设施" }
});

function detectMarketLayers(productLanes = []) {
  const byId = new Map();
  for (const lane of Array.isArray(productLanes) ? productLanes : []) {
    const layer = LANE_MARKET_LAYERS[lane?.id];
    if (layer) byId.set(layer.id, layer);
  }
  return Array.from(byId.values());
}

function findSharedMarketLayers(left = [], right = []) {
  const rightIds = new Set((Array.isArray(right) ? right : []).map((layer) => layer?.id));
  return (Array.isArray(left) ? left : []).filter((layer) => layer?.id && rightIds.has(layer.id));
}

function areMarketLayersCompatible(left = [], right = []) {
  if (!left.length || !right.length) return true;
  return findSharedMarketLayers(left, right).length > 0;
}

module.exports = {
  LANE_MARKET_LAYERS,
  areMarketLayersCompatible,
  detectMarketLayers,
  findSharedMarketLayers
};
