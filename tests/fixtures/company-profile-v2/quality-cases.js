"use strict";

module.exports = [
  {
    id: "fixture-reformed",
    title: "Reformed",
    updatedAt: "2026-07-25T07:00:00.000Z",
    website: "https://reformed.example",
    sections: { 公司简介: "Reformed 提供医疗管理服务。" },
    verificationIssues: ["历史来源混入同名消费品牌内容，需按来源隔离。"]
  },
  {
    id: "fixture-imagi",
    title: "Imagi",
    updatedAt: "2026-07-25T06:00:00.000Z",
    sections: { 公司简介: "Imagi 提供编程教育产品。" },
    verificationIssues: ["同名动画公司来源不可用于当前教育科技主体。"]
  },
  {
    id: "fixture-arrakis",
    title: "Arrakis",
    updatedAt: "2026-07-25T05:00:00.000Z",
    website: "https://arrakis.example",
    companyIntroData: {
      positioning: { content: "工业 AI 软件提供商。" }
    },
    sections: { 公司简介: "Arrakis 开发工业 AI 软件。" },
    verificationIssues: ["历史官网锚点指向同名 DeFi 项目。"]
  },
  {
    id: "fixture-zhijian",
    title: "智简未来",
    updatedAt: "2026-07-25T04:00:00.000Z",
    sections: { 公司简介: "智简未来开发智能化软件。" },
    fundingProjection: { sourceRevision: "funding:new" },
    companyProfile: {
      schemaVersion: 2,
      sourceRevision: "profile:old",
      funding: { projectionRevision: "funding:old" }
    },
    verificationIssues: ["A 轮与天使轮的当前轮次存在冲突。"]
  },
  {
    id: "fixture-assured-health",
    title: "Assured Health",
    updatedAt: "2026-07-25T03:00:00.000Z",
    sections: { 公司简介: "Assured Health 提供数字医疗服务。" },
    verificationIssues: ["Series A 与旧 Seed 展示不一致。"]
  },
  {
    id: "fixture-lucis",
    title: "Lucis",
    updatedAt: "2026-07-25T02:00:00.000Z",
    sections: { 公司简介: "Lucis 提供健康科技产品。" },
    verificationIssues: ["Series A 与旧 Seed 展示不一致。"]
  },
  {
    id: "fixture-business-next",
    title: "BusinessNext",
    updatedAt: "2026-07-25T01:00:00.000Z",
    companyIntroData: {
      positioning: { content: "企业客户关系管理平台。" },
      products: { content: "提供 CRM 和客户数据平台。" },
      progress: { mainBusiness: "已进入多个海外市场。" }
    },
    sections: { 公司简介: "BusinessNext 提供企业软件。" }
  }
];
