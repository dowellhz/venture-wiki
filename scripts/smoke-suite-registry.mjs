export const VALID_TIERS = Object.freeze(["p0", "p1", "p2"]);

export const SMOKE_PROFILES = Object.freeze({
  release: Object.freeze({ tier: "p0", strict: true, implementedOnly: false, mode: "e2e" }),
  "post-deploy": Object.freeze({ tier: "p0", strict: true, implementedOnly: false, mode: "e2e" }),
  nightly: Object.freeze({
    tier: "all",
    strict: true,
    implementedOnly: true,
    mode: "e2e",
    excludeIds: Object.freeze(["wiki-lint-remediation-journey"])
  }),
  "ci-isolated": Object.freeze({
    tier: "p1,p2",
    strict: true,
    implementedOnly: true,
    mode: "ci",
    includeIds: Object.freeze([
      "entry-edit-version-journey",
      "qa-entry-question-journey",
      "wiki-lint-remediation-journey",
      "research-figure-render-journey",
      "ingest-draft-publish-flow",
      "financing-radar-worker-flow",
      "weekly-financing-digest-flow",
      "feishu-webhook-question-flow"
    ])
  })
});

export const SMOKE_SUITES = Object.freeze([
  {
    id: "auth-bootstrap",
    tier: "p0",
    command: ["npm", "run", "smoke:auth-bootstrap"],
    area: "auth",
    purpose: "验证线上/本地认证初始化和管理员登录基础路径可用"
  },
  {
    id: "wiki-directory-tabs",
    tier: "p0",
    command: ["npm", "run", "smoke:wiki-directory-tabs"],
    area: "wiki",
    purpose: "验证知识库分类入口和目录 tab 能正确渲染"
  },
  {
    id: "directory-stability",
    tier: "p0",
    command: ["npm", "run", "smoke:directory-stability"],
    area: "wiki",
    purpose: "验证目录渲染稳定且不会进入加载/后端断开状态"
  },
  {
    id: "company-directory-detail-journey",
    tier: "p0",
    command: ["npm", "run", "smoke:company-directory-detail-journey"],
    area: "company",
    purpose: "验证浏览器从登录、公司目录列表点击进入公司详情页"
  },
  {
    id: "global-search-company-journey",
    tier: "p0",
    command: ["npm", "run", "smoke:global-search-company-journey"],
    area: "search",
    purpose: "验证全局搜索结果能点击进入公司详情页"
  },
  {
    id: "entry-detail-citations",
    tier: "p0",
    command: ["npm", "run", "smoke:entry-detail-citations"],
    area: "entry",
    purpose: "验证条目详情引用和来源展示没有断裂"
  },
  {
    id: "company-detail-sections",
    tier: "p0",
    command: ["npm", "run", "smoke:company-detail-sections"],
    area: "company",
    purpose: "验证公司详情页 14 个核心栏目和详情 HTML 可用"
  },
  {
    id: "company-financial-tables",
    tier: "p0",
    command: ["npm", "run", "smoke:company-financial-tables"],
    area: "company",
    purpose: "验证公司详情页财务与经营数据表格 HTML 结构完整"
  },
  {
    id: "report-completeness",
    tier: "p0",
    command: ["npm", "run", "smoke:report-completeness"],
    area: "report",
    purpose: "验证速递/报告内容不会只读到一半"
  },
  {
    id: "legal-document-layout",
    tier: "p0",
    command: ["npm", "run", "smoke:legal-document-layout"],
    area: "legal",
    purpose: "验证法律问答输入区固定、回答区滚动、预览/问答宽度比例稳定"
  },
  {
    id: "legal-document-preview",
    tier: "p0",
    command: ["npm", "run", "smoke:legal-document-preview"],
    area: "legal",
    purpose: "验证法律文件预览和引用点击只滚动预览区域"
  },
  {
    id: "entry-edit-version-journey",
    tier: "p1",
    command: ["npm", "run", "smoke:entry-edit-version-journey"],
    e2eCommand: ["npm", "run", "smoke:entry-edit-version-e2e"],
    mode: "focused",
    area: "entry",
    purpose: "浏览器级验证条目编辑、保存、版本记录和详情刷新"
  },
  {
    id: "qa-entry-question-journey",
    tier: "p1",
    command: ["npm", "run", "smoke:qa-entry-question-journey"],
    e2eCommand: ["npm", "run", "smoke:qa-entry-question-e2e"],
    ciCommand: ["node", "scripts/smoke-core-write-journey.mjs", "--gate", "qa-model-stub-journey"],
    mode: "focused",
    area: "qa",
    purpose: "验证问答入口能命中知识库条目、返回引用并展示来源"
  },
  {
    id: "wiki-lint-remediation-journey",
    tier: "p1",
    command: ["npm", "run", "smoke:wiki-lint-remediation-journey"],
    e2eCommand: ["npm", "run", "smoke:wiki-lint-remediation-e2e"],
    mode: "focused",
    area: "quality",
    purpose: "验证 wiki lint 修复建议、预览、应用和审计记录"
  },
  {
    id: "entry-pdf-download-journey",
    tier: "p1",
    command: ["npm", "run", "smoke:entry-pdf-download-gate"],
    e2eCommand: ["npm", "run", "smoke:entry-pdf-download"],
    mode: "focused",
    area: "entry",
    purpose: "验证条目 PDF 下载接口和前端下载入口"
  },
  {
    id: "research-figure-render-journey",
    tier: "p1",
    command: ["npm", "run", "smoke:research-figure-render"],
    e2eCommand: ["npm", "run", "smoke:research-figure-render"],
    ciCommand: ["npm", "run", "smoke:research-figure-render"],
    area: "research",
    purpose: "验证研究报告 Markdown 图片在真实 Chromium 中加载且像素非空"
  },
  {
    id: "ingest-draft-publish-flow",
    tier: "p2",
    command: ["npm", "run", "smoke:ingest-draft-publish-flow"],
    ciCommand: ["npm", "run", "smoke:ingest-draft-publish-flow"],
    mode: "focused",
    area: "ingest",
    purpose: "验证材料入库、草稿生成、审核发布和来源绑定的长链路"
  },
  {
    id: "financing-radar-worker-flow",
    tier: "p2",
    command: ["npm", "run", "smoke:financing-radar-flow-gate"],
    e2eCommand: ["npm", "run", "smoke:financing-radar-flow"],
    ciCommand: ["node", "scripts/smoke-financing-radar-flow.mjs", "--min-candidates", "1"],
    mode: "focused",
    area: "radar",
    purpose: "验证融资雷达候选发现、富集、自动归档和发布边界"
  },
  {
    id: "weekly-financing-digest-flow",
    tier: "p2",
    command: ["npm", "run", "smoke:weekly-financing-digest-flow-gate"],
    e2eCommand: ["npm", "run", "smoke:weekly-financing-digest-flow"],
    ciCommand: ["node", "scripts/smoke-weekly-financing-digest-flow.mjs", "--min-digests", "1", "--min-events", "1"],
    mode: "focused",
    area: "weekly-financing",
    purpose: "验证周融资摘要生成、报告完整性和邮件发送前检查"
  },
  {
    id: "feishu-webhook-question-flow",
    tier: "p2",
    command: ["npm", "run", "smoke:feishu-webhook-question-flow"],
    e2eCommand: ["npm", "run", "smoke:feishu-webhook-question-e2e"],
    ciCommand: ["npm", "run", "smoke:feishu-webhook-question-e2e"],
    mode: "focused",
    area: "feishu",
    purpose: "验证飞书 webhook 到企业问答路由的集成路径"
  }
]);
