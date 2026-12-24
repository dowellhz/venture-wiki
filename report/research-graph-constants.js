const EXTRACTOR_VERSION = "research-graph-v1";
const MAX_TEXT_SCAN = 30000;
const MAX_TOPIC_NODES = 12;
const MAX_TECH_NODES = 24;
const MAX_STANDARD_NODES = 16;
const MAX_COMPANY_NODES = 24;
const MAX_METRIC_NODES = 32;
const MAX_PENDING_REFERENCES = 40;

const COMMON_ACRONYMS = new Set(["AI", "IT", "IP", "API", "PDF", "URL", "HTTP", "HTTPS"]);
const COMMON_COMPANY_FALSE_POSITIVES = new Set([
  "市场公司",
  "行业公司",
  "中国公司",
  "全球公司",
  "技术公司",
  "应用公司",
  "产业链公司"
]);
const COMMON_RELATION_LABELS = new Set([
  "ai",
  "行业",
  "行业概览",
  "技术",
  "技术研究",
  "商业前景",
  "投资价值",
  "摘要",
  "背景",
  "市场",
  "公司",
  "企业",
  "系统",
  "模型",
  "平台",
  "算法",
  "标准",
  "规范",
  "主要玩家",
  "上市公司",
  "创业公司",
  "中国创业公司",
  "美国创业公司",
  "核心技术",
  "应用场景",
  "发展趋势",
  "产业链",
  "参考来源"
]);

const DEFAULT_KNOWLEDGE_BASE = {
  concepts: [
    { name: "具身智能", terms: ["具身智能", "具身AI", "Embodied AI", "Embodied Intelligence"] },
    { name: "灵巧手", terms: ["灵巧手", "Dexterous Hand", "机器人手", "仿生手"] },
    { name: "世界模型", terms: ["世界模型", "World Model", "隐式世界模型", "Latent World Model"] },
    { name: "Latent World Action Model", terms: ["Latent World Action Model", "LWAM", "隐式世界动作模型", "潜在世界动作模型"] },
    { name: "LLM Memory", terms: ["LLM Memory", "长期记忆", "模型记忆", "Memory"] },
    { name: "AI存储", terms: ["AI存储", "AI Storage", "存储系统", "近存储计算", "Near-Storage Computing"] },
    { name: "高带宽闪存", terms: ["High Bandwidth Flash", "HBF", "高带宽闪存"] },
    { name: "QLC", terms: ["QLC", "QLC NAND", "QLC在存储系统"] },
    { name: "3D打印", terms: ["3D打印", "3D打印机", "增材制造", "Additive Manufacturing"] },
    { name: "保健品", terms: ["保健品", "VDS", "膳食补充剂", "中国保健品", "健康食品"] },
    { name: "维生素", terms: ["维生素", "Vitamin", "Vitamins", "复合维生素", "矿物质补充剂"] }
  ],
  relations: [
    { from: "具身智能", to: "灵巧手", relation: "contains", weight: 0.88, reason: "灵巧手是具身智能机器人执行与操作能力的重要部件" },
    { from: "具身智能", to: "世界模型", relation: "uses", weight: 0.78, reason: "世界模型常用于具身智能的环境理解、预测和规划" },
    { from: "Latent World Action Model", to: "世界模型", relation: "specializes", weight: 0.9, reason: "Latent World Action Model 属于隐式/潜在世界模型在动作预测与规划方向的具体模型形态" },
    { from: "灵巧手", to: "世界模型", relation: "adjacent", weight: 0.62, reason: "灵巧手控制与世界模型都服务于机器人操作和规划闭环" },
    { from: "AI存储", to: "LLM Memory", relation: "supports", weight: 0.82, reason: "LLM Memory 对存储层级、检索和数据管理能力有直接需求" },
    { from: "AI存储", to: "高带宽闪存", relation: "adjacent", weight: 0.78, reason: "高带宽闪存是 AI 存储架构中的潜在关键介质方向" },
    { from: "AI存储", to: "QLC", relation: "adjacent", weight: 0.74, reason: "QLC NAND 与 AI 存储系统的容量、成本和性能权衡相关" },
    { from: "高带宽闪存", to: "QLC", relation: "same_stack", weight: 0.7, reason: "高带宽闪存和 QLC 都属于 NAND/闪存技术栈讨论范围" },
    { from: "LLM Memory", to: "世界模型", relation: "adjacent", weight: 0.58, reason: "LLM Memory 与世界模型都涉及模型状态、长期上下文和环境表征" },
    { from: "保健品", to: "维生素", relation: "contains", weight: 0.86, reason: "维生素和矿物质补充剂是保健品/VDS 市场中的核心品类" }
  ],
  ignoredCandidates: []
};

module.exports = {
  EXTRACTOR_VERSION,
  MAX_TEXT_SCAN,
  MAX_TOPIC_NODES,
  MAX_TECH_NODES,
  MAX_STANDARD_NODES,
  MAX_COMPANY_NODES,
  MAX_METRIC_NODES,
  MAX_PENDING_REFERENCES,
  COMMON_ACRONYMS,
  COMMON_COMPANY_FALSE_POSITIVES,
  COMMON_RELATION_LABELS,
  DEFAULT_KNOWLEDGE_BASE
};
