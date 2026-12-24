"use strict";

const PRODUCT_LANES = Object.freeze([
  {
    id: "gpu",
    label: "GPU",
    aliases: [
      "gpgpu", "gpu芯片", "gpu处理器", "gpu加速卡", "gpu显卡",
      "图形处理器", "图形处理芯片", "图形渲染芯片", "显卡芯片"
    ]
  },
  {
    id: "optoelectronic_chip",
    label: "光电芯片",
    aliases: ["vcsel", "dfb激光", "eml", "光电芯片", "光通信芯片", "激光器芯片", "光子芯片"]
  },
  {
    id: "analog_chip",
    label: "模拟芯片",
    aliases: [
      "模拟芯片", "模拟集成电路", "运算放大器", "电源管理芯片",
      "信号链芯片", "模数转换器", "数模转换器", "adc", "dac"
    ]
  },
  {
    id: "cpu",
    label: "CPU",
    aliases: ["cpu", "中央处理器", "服务器处理器"]
  },
  {
    id: "ai_accelerator",
    label: "AI 加速芯片",
    aliases: [
      "npu", "ai加速芯片", "ai推理芯片", "ai训练芯片", "ai计算芯片",
      "大算力ai芯片", "ai芯片的研发", "训练芯片", "推理芯片",
      "神经网络处理器", "加速卡"
    ]
  },
  {
    id: "mcu",
    label: "MCU",
    aliases: ["mcu", "微控制器", "单片机芯片"]
  },
  {
    id: "memory_chip",
    label: "存储芯片",
    aliases: ["dram", "nand", "nor flash", "存储芯片", "闪存芯片"]
  },
  {
    id: "rf_chip",
    label: "射频芯片",
    aliases: ["射频芯片", "射频前端", "功率放大器芯片", "低噪声放大器"]
  },
  {
    id: "power_semiconductor",
    label: "功率半导体",
    aliases: ["igbt", "sic", "gan", "功率半导体", "碳化硅芯片", "氮化镓芯片"]
  },
  {
    id: "sensor_chip",
    label: "传感器芯片",
    aliases: ["mems", "cmos图像传感器", "传感器芯片", "图像传感器芯片"]
  },
  {
    id: "fpga",
    label: "FPGA",
    aliases: ["fpga", "现场可编程门阵列"]
  },
  {
    id: "enterprise_storage",
    label: "企业级存储",
    minimumStrongSignals: 2,
    aliases: ["软件定义存储", "分布式存储", "对象存储", "统一存储", "全闪存储"]
  },
  {
    id: "video_generation",
    label: "视频生成",
    aliases: ["文生视频", "图生视频", "视频生视频", "视频生成模型", "生成式视频"]
  },
  {
    id: "foundation_model",
    label: "基础模型",
    aliases: ["大语言模型", "基础大模型", "预训练模型", "端侧大模型", "多模态大模型"]
  },
  {
    id: "model_serving",
    label: "模型服务平台",
    aliases: ["模型云服务", "大模型云服务", "模型api服务", "推理云服务", "maas平台"]
  },
  {
    id: "conversational_ai",
    label: "智能语音与对话",
    aliases: ["对话式人工智能", "智能语音", "语音识别", "语音合成"]
  }
]);

const BROAD_CATEGORIES = new Set([
  "半导体与硬件 / 芯片设计",
  "半导体与硬件 / AI 芯片",
  "AI 与智能化 / 大模型",
  "AI 与智能化 / AI 应用"
]);

function detectProductLanes(values = []) {
  const text = normalizeLaneText((Array.isArray(values) ? values : [values])
    .filter(Boolean)
    .join("\n"));
  if (!text) return [];
  return PRODUCT_LANES
    .map((lane) => {
      const matchedAliases = lane.aliases.filter((alias) => includesAlias(text, alias));
      if (!matchedAliases.length) return null;
      return {
        id: lane.id,
        label: lane.label,
        strong: matchedAliases.length >= Number(lane.minimumStrongSignals || 1)
      };
    })
    .filter(Boolean);
}

function findSharedProductLanes(left = [], right = []) {
  const rightById = new Map((Array.isArray(right) ? right : [])
    .filter((lane) => lane?.id)
    .map((lane) => [lane.id, lane]));
  return (Array.isArray(left) ? left : [])
    .filter((lane) => lane?.id && rightById.has(lane.id))
    .map((lane) => ({
      ...lane,
      strong: Boolean(lane.strong && rightById.get(lane.id)?.strong)
    }));
}

function hasPreciseSharedCategory(categories = []) {
  return (Array.isArray(categories) ? categories : [])
    .some((category) => category && !BROAD_CATEGORIES.has(category));
}

function includesAlias(text, alias) {
  const normalizedAlias = normalizeLaneText(alias);
  if (!normalizedAlias) return false;
  if (/^[a-z0-9]+$/i.test(normalizedAlias)) {
    return new RegExp(`(^|[^a-z0-9])${escapeRegExp(normalizedAlias)}([^a-z0-9]|$)`, "i").test(text);
  }
  return compactLaneText(text).includes(compactLaneText(normalizedAlias));
}

function normalizeLaneText(value = "") {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function compactLaneText(value = "") {
  return normalizeLaneText(value).replace(/\s+/g, "");
}

function escapeRegExp(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  BROAD_CATEGORIES,
  PRODUCT_LANES,
  detectProductLanes,
  findSharedProductLanes,
  hasPreciseSharedCategory
};
